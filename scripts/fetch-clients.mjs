// ETL: lê clientes ativos + sinais financeiros REAIS da base ELLEVEN (PostgreSQL)
// e gera src/data/realClients.json. NENHUM dado mockado.
//   - amostra de N clientes (identidade real)
//   - por contrato (contract_number): faturas no prazo / atrasadas / em aberto,
//     renegociações e desbloqueios por confiança
//   - formas de pagamento ativas (para config dinâmica)
//   - série mensal real de adimplência + totais reais (clientes, contratos, MRR)
// Uso: node scripts/fetch-clients.mjs [sampleSize=2000 | full]
//   sem argumento → amostra de 2000 | 'full'/'all'/'0' → BASE COMPLETA
//
// As queries SQL ficam no registro central scripts/queries/ (editáveis pela
// tela de Configurações). Aqui obtemos o SQL EFETIVO de cada uma (override do
// usuário, se houver, senão o default) via buildEffectiveQueries().
import { writeFileSync, mkdirSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { makePool } from './db.mjs'
import { makeMariaPool } from './db-maria.mjs'
import { aplicarCsat } from './csat.mjs'
import { makeAutoIspPool } from './db-autoisp.mjs'
import { buildEffectiveQueries } from './queries/index.mjs'
import { FROM_DATE, NON_BILLED_CONTRACT_TYPES } from './queries/registry.mjs'
import { buildCohort } from './queries/cohort.mjs'
// Financeiro (FIN-01): as faixas saem do mesmo módulo para ativos e cancelados.
import { applyFinancialRows } from './fin/financialJoin.mjs'
import { exposureMonths, activeWindowStartFor, activeRefDate } from '../src/features/field-engine/exposure.ts'
// M8/M12: jornada da 1ª instalação (horas úteis do BKO + A1 do uMov via Data Hub)
import { computeJourneys, umovSalesSince } from './sla/journey.mjs'
import { applyPonRelative, PON_MIN_PEERS } from './conn/ponRelative.mjs'
import { applyNetworkRows, windowMonths, ymOfDate, coveredMonths, LIFT_TOLERANCE_MONTHS } from './net/networkJoin.mjs'
import { saleChannelKey, personTypeOf } from '../src/features/commercial-engine/commercialConfig.ts'
import { wifiGenerationOf } from '../src/features/connection-engine/connectionConfig.ts'
import { isCorpInsignia, clientSegmentOf } from '../src/utils/segmentation.ts'
import { loadUmovIndex, createUmovMatcher } from './sla/umov.mjs'
import { supportFromRow } from '../src/features/support-engine/supportRow.ts'

const __dirname = dirname(fileURLToPath(import.meta.url))
// Snapshot gzipado. Caminho configurável por SNAPSHOT_OUT (o job noturno grava
// no volume compartilhado); sem a env, cai no asset estático servido no dev.
const OUT = process.env.SNAPSHOT_OUT
  ? resolve(process.env.SNAPSHOT_OUT)
  : resolve(__dirname, '../public/realClients.data')
const ARG = (process.argv[2] || '').toLowerCase()
const FULL = ARG === 'full' || ARG === 'all' || ARG === '0'
const SAMPLE_SIZE = FULL ? Infinity : (Number(process.argv[2]) || 2000)
// PII/geo não usados no front — removidos do snapshot (privacidade + tamanho).
const STRIP_FIELDS = ['cpfCnpj', 'phone', 'email', 'lat', 'lng', 'state']

// Lista distinta { value, count } de um atributo string dos clientes, ordenada
// por frequência desc — mesmo shape das listas comerciais/conexão do payload.
function distinctFromClients(clients, pick) {
  const counts = new Map()
  for (const c of clients) {
    const v = (pick(c) || '').trim()
    if (!v) continue
    counts.set(v, (counts.get(v) || 0) + 1)
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count)
}

// SQL efetivo de cada query (override do usuário ?? default), do registro
// central. {{sampleClause}} é resolvido conforme amostra/base completa.
const EFFECTIVE = buildEffectiveQueries({ full: FULL })
const {
  Q_TOTALS, Q_BY_CITY, Q_PAYFORMS, Q_SAMPLE, Q_MONTHLY_OK,
  Q_COMM_CHANNEL, Q_COMM_SELLERS, Q_COMM_PLANS, Q_COMM_VALUES, Q_COMM_CITIES, Q_COMM_HOODS, Q_COMM_CGENDER, Q_COMM_SGENDER,
  Q_CONN_AGG, Q_CONN_MODELS,
  Q_FIELD_PROT, Q_FIELD_SCHED, Q_FIELD_REASONS, Q_FIELD_REASON_LIST, Q_FIELD_TECH_LIST, Q_FIELD_IMPROD, Q_FIELD_CLIENT_REQ, Q_FIELD_PREVENT, Q_FIELD_REAG,
  Q_INST_PROT, Q_INST_SCHED, Q_INST_TECH_LIST, Q_INST_IMPROD, Q_INST_REAG, Q_INST_JOURNEY, Q_UMOV_SALES,
  Q_REL_PROT, Q_REL_DIM, Q_REL_TYPE_LIST, Q_REL_ATT_LIST,
  Q_SUP_PROT,
  Q_MARIA_SPLITTER, Q_MARIA_CSAT, Q_NET_INFRA, Q_NET_INFRA_CANCELLED,
  Q_INV_AGG, Q_INV_DIAS, Q_RENEG_AGG, Q_TRUST_AGG,
  Q_AUTOISP_ONU_STATUS, Q_AUTOISP_ONU_HEALTH, Q_AUTOISP_ONU_LAN, Q_AUTOISP_CPE, Q_AUTOISP_WIFI,
  Q_WD_PROT, Q_PERSON_SEGMENT, Q_RADIO_CONTRACTS,
} = EFFECTIVE

// Prazo maior para pegar conexão: inclui a espera na fila do pool enquanto as
// ~18 queries do bloco paralelo dividem 10 conexões (ver scripts/db.mjs).
const pool = makePool({
  connectionTimeoutMillis: Math.max(15000, Number(process.env.DB_ELLEVEN_QUEUE_TIMEOUT_MS) || 300000),
  // 23/12/2026: com a base maior, retiradas passou dos 120 s na carga completa.
  statementTimeoutMillis: Math.max(120000, Number(process.env.DB_ELLEVEN_STATEMENT_TIMEOUT_MS) || 300000),
})
console.log(`Conectado em ${process.env.DB_ELLEVEN_HOST}/${process.env.DB_ELLEVEN_DATABASE}. Coletando…`)

try {
  // (dentro do try: o check-parity corta o arquivo aqui e não tem pool)
  // Erro e lentidão saem com o nome da consulta: o banco só diz "statement timeout".
  const queryIds = new Map(Object.entries(EFFECTIVE).map(([id, sql]) => [sql, id]))
  const runQuery = pool.query.bind(pool)
  pool.query = async (sql, params) => {
    const id = queryIds.get(sql) ?? String(sql).trim().slice(0, 60)
    const t0 = Date.now()
    try {
      return await runQuery(sql, params)
    } catch (e) {
      e.message = `[${id} após ${Math.round((Date.now() - t0) / 1000)} s] ${e.message}`
      throw e
    } finally {
      if (Date.now() - t0 > 30000) console.log(`  consulta lenta: ${id} ${Math.round((Date.now() - t0) / 1000)} s`)
    }
  }

  // Retiradas é a consulta mais pesada (varre os relatos): roda sozinha, antes do
  // bloco paralelo, para não disputar o banco com as demais.
  const wdProt = await pool.query(Q_WD_PROT)

  const [totals, byCity, payforms, sample, commSellers, commPlans, commValues, commCities, commHoods, commCGender, commSGender, connModels, fieldReasonList, fieldTechList, instTechList, relTypeList, relAttList, personSegment, radioContracts] = await Promise.all([
    pool.query(Q_TOTALS),
    pool.query(Q_BY_CITY),
    pool.query(Q_PAYFORMS),
    pool.query(Q_SAMPLE, FULL ? [] : [Math.ceil(SAMPLE_SIZE * 1.25)]),
    pool.query(Q_COMM_SELLERS),
    pool.query(Q_COMM_PLANS),
    pool.query(Q_COMM_VALUES),
    pool.query(Q_COMM_CITIES),
    pool.query(Q_COMM_HOODS),
    pool.query(Q_COMM_CGENDER),
    pool.query(Q_COMM_SGENDER),
    pool.query(Q_CONN_MODELS),
    pool.query(Q_FIELD_REASON_LIST),
    pool.query(Q_FIELD_TECH_LIST),
    pool.query(Q_INST_TECH_LIST),
    pool.query(Q_REL_TYPE_LIST),
    pool.query(Q_REL_ATT_LIST),
    pool.query(Q_PERSON_SEGMENT),
    pool.query(Q_RADIO_CONTRACTS),
  ])
  // Rádio da operação vendida: sai também das retiradas.
  const radio = new Set(radioContracts.rows.map((r) => String(r.contract_number)))
  const segmentByPerson = new Map(personSegment.rows.map((r) => [String(r.client_id), clientSegmentOf(r.has_internet === true, r.has_phone === true)]))

  // ── Retiradas de equipamento — rollup (base-wide, protocolo-a-protocolo) ──
  // wdProt: uma linha por protocolo { protocol, contract_number, is_cancelled,
  // retrieved, technician, visits, outcome_date }. Agregamos aqui em KPIs/
  // rankings/histograma e montamos um índice por CONTRATO (wdByContract) para
  // cruzar com os cancelados adiante (nível pessoa).
  const wdByContract = new Map() // contract_number -> { protocols, retrieved, visits, technicians:Set, lastDate }
  const wdProtocols = []         // linhas cruas por protocolo (compactas) p/ o filtro por período no detalhe
  const withdrawals = (() => {
    const st = { cancelled: { total: 0, retrieved: 0 }, active: { total: 0, retrieved: 0 } }
    const techMap = new Map() // nome -> { protocols, retrieved, visits }
    const histo = new Map()   // '1'|'2'|'3'|'4+' -> count
    let total = 0, retrieved = 0, visitsSum = 0
    for (const r of wdProt.rows) {
      if (radio.has(String(r.contract_number))) continue
      total++
      const got = r.retrieved === true
      const v = Number(r.visits) || 0
      visitsSum += v
      if (got) retrieved++
      // linha crua compacta p/ o detalhe: x=cancelado, r=retirado, v=visitas,
      // t=técnico, d=data do desfecho (usada no filtro por período da tela).
      wdProtocols.push({
        // nº do contrato: usado para pôr os atributos dos filtros, e removido depois
        cn: r.contract_number != null ? String(r.contract_number) : '',
        x: r.is_cancelled ? 1 : 0,
        r: got ? 1 : 0,
        v,
        t: (r.technician || '').trim(),
        d: r.outcome_date ? new Date(r.outcome_date).toISOString().slice(0, 10) : null,
      })
      const bucket = r.is_cancelled ? st.cancelled : st.active
      bucket.total++; if (got) bucket.retrieved++
      const name = (r.technician || '').trim() || '(sem técnico)'
      const tm = techMap.get(name) || { protocols: 0, retrieved: 0, visits: 0 }
      tm.protocols++; if (got) tm.retrieved++; tm.visits += v
      techMap.set(name, tm)
      const key = v >= 4 ? '4+' : String(v || 1)
      histo.set(key, (histo.get(key) || 0) + 1)
      // índice por contrato
      const cn = r.contract_number != null ? String(r.contract_number) : ''
      if (cn) {
        let e = wdByContract.get(cn)
        if (!e) { e = { protocols: 0, retrieved: 0, visits: 0, technicians: new Set(), lastDate: null }; wdByContract.set(cn, e) }
        e.protocols++; if (got) e.retrieved++; e.visits += v
        if (r.technician && r.technician.trim()) e.technicians.add(r.technician.trim())
        const od = r.outcome_date ? new Date(r.outcome_date).toISOString().slice(0, 10) : null
        if (od && (!e.lastDate || od > e.lastDate)) e.lastDate = od
      }
    }
    const technicians = [...techMap.entries()]
      .map(([value, t]) => ({
        value, protocols: t.protocols, retrieved: t.retrieved,
        successRate: t.protocols ? t.retrieved / t.protocols : 0,
        avgVisits: t.protocols ? t.visits / t.protocols : 0,
      }))
      .sort((a, b) => b.protocols - a.protocols)
    return {
      total, retrieved, notRetrieved: total - retrieved,
      successRate: total ? retrieved / total : 0,
      avgVisits: total ? visitsSum / total : 0,
      contractsWithWithdrawal: wdByContract.size,
      byStatus: st,
      technicians,
      visitsHistogram: ['1', '2', '3', '4+'].map((k) => ({ visits: k, count: histo.get(k) || 0 })),
      // cancellation{} e people[] preenchidos após materializar os cancelados.
      cancellation: null,
      people: [],
    }
  })()
  console.log(`Retiradas: ${withdrawals.total} protocolos · ${withdrawals.retrieved} retirados (${(withdrawals.successRate * 100).toFixed(0)}%) · ${withdrawals.technicians.length} motoboys · ${wdByContract.size} contratos.`)

  const t = totals.rows[0]
  console.log(`Totais: ${t.clients} clientes, ${t.contracts} contratos, MRR R$ ${Number(t.mrr).toLocaleString('pt-BR')}`)

  // ── Uma linha por CONTRATO ───────────────────────────────────────────────
  // Antes isto deduplicava por `client_id` e ficava com o primeiro contrato de
  // cada pessoa. Custo medido: 3.356 dos 86.603 contratos nunca eram
  // analisados (e o MRR deles não entrava em receita em risco). Quem tem 3
  // contratos e cancela 1 aparecia como "não cancelou"; 2.838 pessoas têm mais
  // de um contrato, e uma tem 25.
  //
  // A unidade do sistema é o CONTRATO. A identidade (`clientId`, que as engines
  // usam para agrupar) aponta para o número do contrato; a pessoa continua
  // disponível em `personId` para quem quiser a visão por assinante.
  const byClient = new Map()
  for (const r of sample.rows) {
    // Cortesia e afins carregam o preço de TABELA do plano, mas nunca são
    // faturados. Sem zerar aqui, esse valor vira "receita em risco" em toda a
    // plataforma — já apareceu a própria SEBRATEL na lista de receita a perder.
    // O cliente continua na base, com score e ranking; só a receita é zero.
    const naoFaturado = NON_BILLED_CONTRACT_TYPES.includes((r.payment_form || '').trim())
    const price = naoFaturado ? 0 : (Number(r.selling_price) || 0)
    // Sem número de contrato não há identidade estável — a linha não entra.
    const contractNumber = r.contract_number != null ? String(r.contract_number) : ''
    if (!contractNumber || byClient.has(contractNumber)) continue
    const toDate = (x) => (x ? new Date(x).toISOString().slice(0, 10) : null)
    byClient.set(contractNumber, {
      clientId: contractNumber,
      personId: String(r.client_id),
      name: r.client_name?.trim() || 'Cliente sem nome',
      clientGender: r.client_gender != null ? String(r.client_gender) : '(sem gênero)',
      clientBirth: toDate(r.client_birth),
      seller: r.seller_name?.trim() || '(sem vendedor)',
      sellerGender: r.seller_gender != null ? String(r.seller_gender) : '(sem gênero)',
      sellerBirth: toDate(r.seller_birth),
      sellerAdmitted: toDate(r.seller_admitted),
      contractNumber,
      contractDate: r.created_contract ? new Date(r.created_contract).toISOString().slice(0, 10) : null,
      plan: r.plan_name?.trim() || 'Sem plano',
      monthlyValue: price,
      // Marca para a tela poder dizer "R$ 0 porque não é faturado", em vez de
      // parecer dado faltando.
      notBilled: naoFaturado || undefined,
      paymentForm: r.payment_form?.trim() || 'Não informado',
      city: r.city?.trim() || 'Não informado',
      neighborhood: r.neighborhood?.trim() || '(s/ bairro)',
      state: r.state?.trim() || '',
      cpfCnpj: r.cpf_cnpj ?? '',
      // C4/D7: só o tipo (PF/PJ) segue no snapshot; o cpfCnpj é removido (STRIP_FIELDS)
      personType: personTypeOf(r.cpf_cnpj),
      corp: isCorpInsignia(r.insignia_id) || undefined,
      clientSegment: segmentByPerson.get(String(r.client_id)),
      phone: r.phone ?? '',
      email: r.email ?? '',
      lat: r.lat != null ? Number(r.lat) : null,
      lng: r.lng != null ? Number(r.lng) : null,
      // sinais reais (preenchidos abaixo)
      onTimeInvoices: 0, lateInvoices: 0, overdueInvoices: 0, totalInvoices: 0,
      renegotiations: 0, trustReleases: 0,
      equipment: [],
      onuStatusCounts: {},
      protocolCount: 0, scheduleCount: 0, slaLateCount: 0, avgSlaDays: 0,
      reasons: [], technicians: [], improdCodes: {}, installImprodCodes: {}, preventiveMonths: 0, reagProtocols: 0, installReagProtocols: 0,
      installProtocols: 0, installScheduleCount: 0, installSlaLateCount: 0,
      installAvgSlaDays: 0, installSaleToScheduleDays: 0, installTechnicians: [],
      relProtocolCount: 0, relRecurrenceDays: 0, relAvgOverageHours: 0,
      relCancelThreats: 0, relTypes: [], relAttendants: [],
      netSite: '', netConcentrator: '', netAccessPoint: '', netSplitter: '', netSplitterCode: '',
      netSlot: '', netPon: '', netMassiveCount: 0, netMassiveMonths: [], netAvgOfflineMin: 0, netAvgOverageMin: 0,
    })
  }
  const clients = FULL ? Array.from(byClient.values()) : Array.from(byClient.values()).slice(0, SAMPLE_SIZE)
  const byContract = new Map(clients.filter((c) => c.contractNumber).map((c) => [c.contractNumber, c]))
  // Índice por PESSOA → lista de contratos. Algumas queries devolvem client_id
  // (infra de rede, fallback de ONU); como a pessoa pode ter vários contratos,
  // o sinal dela precisa chegar em TODOS eles. Com um Map 1:1 aqui, o segundo
  // contrato ficava sem infra e sem quedas de PPPoE, silenciosamente.
  const byPersonId = new Map()
  for (const c of clients) {
    const arr = byPersonId.get(c.personId)
    if (arr) arr.push(c); else byPersonId.set(c.personId, [c])
  }
  const contractNumbers = Array.from(byContract.keys())
  console.log(`Amostra: ${clients.length} contratos de ${byPersonId.size} pessoas. Buscando sinais financeiros…`)

  // MariaDB — massivas por splitter_code (cross-DB)
  const maria = await makeMariaPool()
  const massiveBySplitter = new Map()
  try {
    const [rows] = await maria.query(Q_MARIA_SPLITTER)
    // splitter → mês (AAAA-MM) → somas do mês. A janela de 12 meses é
    // aplicada por contrato em applyNetworkRows.
    for (const r of rows) {
      if (!r.ym) continue
      const code = String(r.splitter_code)
      let byMonth = massiveBySplitter.get(code)
      if (!byMonth) { byMonth = new Map(); massiveBySplitter.set(code, byMonth) }
      byMonth.set(String(r.ym), {
        count: Number(r.massive_count) || 0,
        offlineSum: Number(r.offline_sum_min) || 0,
        overageSum: Number(r.overage_sum_min) || 0,
        overageN: Number(r.overage_n) || 0,
      })
    }

    // CSAT da URA ligado ao contrato pelo TELEFONE — aqui, antes do
    // STRIP_FIELDS, que é o único momento em que o telefone existe. Do
    // snapshot sai só a nota e a data; nenhum dado pessoal.
    // Falhar aqui NÃO derruba a carga: o campo fica vazio e a régua de
    // detrator simplesmente não seleciona ninguém — igual aos outros
    // trechos opcionais (AutoISP, Data Hub).
    let csatRows = []
    try {
      const [r] = await maria.query(Q_MARIA_CSAT)
      csatRows = r
    } catch (e) {
      console.warn(`  CSAT (relatório 107): falhou — ${e.message} (contratos ficam sem nota)`)
    }
    const csat = aplicarCsat(clients, csatRows)
    console.log(
      `CSAT (MariaDB): ${csat.telefonesNoCsat} telefones na pesquisa · ` +
      `${csat.comCsat} contratos casaram · ${csat.detratores} com última nota 1-2 · ` +
      `${csat.compartilhados} em telefone dividido por mais de um contrato`,
    )
  } finally { await maria.end() }
  // Totais da janela de 12 meses que termina no mês da carga (cabeçalho da tela).
  // RG-08: mês da referência = mês do DIA ANTERIOR à carga (carga à meia-noite),
  // igual à janela dos outros módulos; na carga de 01/01 ainda vale dezembro.
  const massiveRefYm = activeRefDate().slice(0, 7)
  const massiveWindow = new Set(windowMonths(massiveRefYm))
  let totalMassives = 0, totalMassivesAll = 0, massiveFirstYm = ''
  const massiveCodes = []
  for (const [code, byMonth] of massiveBySplitter) {
    let inWindow = 0
    for (const [ym, m] of byMonth) {
      totalMassivesAll += m.count
      if (massiveWindow.has(ym)) inWindow += m.count
      if (!massiveFirstYm || ym < massiveFirstYm) massiveFirstYm = ym
    }
    if (inWindow > 0) { totalMassives += inWindow; massiveCodes.push(code) }
  }
  console.log(`Massivas (MariaDB): ${totalMassives} em ${massiveCodes.length} splitters nos 12 meses até ${massiveRefYm} (${totalMassivesAll} no histórico, desde ${massiveFirstYm || '—'}).`)

  // AutoISP — quedas de PPPoE: mudanças de status da ONU agregadas por
  // contrato + status (cross-DB). Banco opcional: sem DB_AUTOISP_* no .env o
  // ETL segue sem o sinal (onuStatusCounts fica vazio). O casamento com a base
  // é por contract_id (→ contract_number) com fallback em client_id, só para
  // contrato com conexão própria (ver applyOnu).
  const onuByContract = new Map()
  const onuByClient = new Map()
  // Dias (AAAA-MM-DD, Brasília) com cada status negativo — base da régua de 90
  // dias das quedas de PPPoE (ver applyOnu).
  const onuDaysByContract = new Map()
  const onuDaysByClient = new Map()
  const addDays = (map, id, status, dias) => {
    const m = map.get(id) || {}
    const set = m[status] || (m[status] = new Set())
    for (const d of dias) set.add(d)
    map.set(id, m)
  }
  if (process.env.DB_AUTOISP_HOST) {
    // AutoISP é opcional e falhava em SILÊNCIO: se a query falhasse (ex.: banco
    // AutoISP ocupado/lento na janela da madrugada → timeout), o ETL seguia sem
    // as quedas e ninguém era avisado. Como o re-run manual costuma funcionar (a
    // carga já passou), aqui a gente RETENTA com backoff antes de desistir — e,
    // se desistir, avisa ALTO (não some calado). Nº de tentativas: AUTOISP_RETRIES.
    const ATTEMPTS = Math.max(1, Number(process.env.AUTOISP_RETRIES) || 3)
    // Um pool só para TODAS as consultas do AutoISP, e elas rodam em SÉRIE.
    // Em paralelo seriam 4 varreduras simultâneas no banco deles — o oposto do
    // que queremos. Em série o conjunto todo leva ~15s fora a query de quedas.
    const autoisp = makeAutoIspPool()
    // Retenta por consulta, não pelo bloco: assim uma falha no sinal de enlace
    // não custa 3 re-execuções da query de quedas (que varre 4,3 mi de linhas).
    const tryQuery = async (label, sql, params = []) => {
      for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
        try {
          const t0 = Date.now()
          const res = await autoisp.query(sql, params)
          console.log(`  ${label}: ${res.rows.length} linhas em ${((Date.now() - t0) / 1000).toFixed(1)}s`)
          return res
        } catch (e) {
          console.warn(`  ${label}: tentativa ${attempt}/${ATTEMPTS} falhou — ${e.message}`)
          if (attempt < ATTEMPTS) await new Promise((r) => setTimeout(r, attempt * 15000)) // backoff 15s, 30s…
        }
      }
      return null
    }
    try {
      console.log('AutoISP — coletando sinais de conexão…')
      const onuRes = await tryQuery('quedas de PPPoE', Q_AUTOISP_ONU_STATUS, [FROM_DATE])
      if (onuRes) {
        for (const r of onuRes.rows) {
          const status = (r.new_status || '').trim()
          const qty = Number(r.qty) || 0
          if (!status || !qty) continue
          const dias = r.dias ? String(r.dias).split(' ').filter(Boolean) : []
          if (dias.length) {
            if (r.contract_id != null) addDays(onuDaysByContract, String(r.contract_id), status, dias)
            if (r.client_id != null) addDays(onuDaysByClient, String(r.client_id), status, dias)
          }
          if (r.contract_id != null) {
            const m = onuByContract.get(String(r.contract_id)) || {}
            m[status] = (m[status] || 0) + qty
            onuByContract.set(String(r.contract_id), m)
          }
          if (r.client_id != null) {
            const m = onuByClient.get(String(r.client_id)) || {}
            m[status] = (m[status] || 0) + qty
            onuByClient.set(String(r.client_id), m)
          }
        }
      } else {
        console.warn(`⚠️  ONU (AutoISP): FALHOU em ${ATTEMPTS} tentativa(s) — o snapshot vai SEM as quedas de PPPoE. Provável carga/janela do banco AutoISP no horário do ETL (ETL_HOUR=${process.env.ETL_HOUR ?? '3'}).`)
      }

      // ── Qualidade do enlace (foto atual) ──
      // As três consultas varrem a base INTEIRA do AutoISP (215 mil ONUs), mas
      // gravamos direto no objeto do cliente via byContract: nada de mapa
      // intermediário, então o pico de memória é só o resultado da consulta da
      // vez (~42 MB na maior) em vez de um índice de 215 mil entradas.
      let hits = { health: 0, lan: 0, cpe: 0, wifi: 0 }
      const healthRes = await tryQuery('enlace óptico', Q_AUTOISP_ONU_HEALTH)
      if (healthRes) {
        for (const r of healthRes.rows) {
          const c = byContract.get(String(r.contract_id))
          if (!c) continue
          // Leitura óptica válida fica entre −5 e −40 dBm. O AutoISP guarda
          // milhares de linhas entre −9 e 0 (e zeros) que são ONU sem leitura,
          // não sinal excelente — se entrassem, virariam "atenuação ótima".
          const rx0 = r.calculated_rx_power != null ? Number(r.calculated_rx_power) : null
          const rx = rx0 != null && rx0 <= -5 && rx0 >= -40 ? rx0 : null
          // Um contrato pode ter MAIS DE UMA ONU (contracted_services distintos).
          // Sem critério, a última linha lida ganhava e o score do cliente
          // dependia da ordem do banco. Fica com a PIOR leitura: é ela que
          // explica a reclamação, e o pior enlace é o que limita o cliente.
          const pior = c.connRxPower == null || (rx != null && rx < c.connRxPower)
          if (pior) {
            if (rx != null) c.connRxPower = rx
            c.connOnuStatus = (r.calculated_status || '').trim() || 'sem_leitura'
          } else if (c.connOnuStatus === undefined) {
            c.connOnuStatus = (r.calculated_status || '').trim() || 'sem_leitura'
          }
          const dist = r.distance != null ? Number(r.distance) : null
          if (dist != null && dist > 0) c.connFiberDistanceM = Math.max(c.connFiberDistanceM ?? 0, dist)
          const temp = r.optical_temperature != null ? Number(r.optical_temperature) : null
          if (temp != null && temp > 0) c.connOnuTempC = Math.max(c.connOnuTempC ?? 0, temp)
          hits.health++
        }
      }
      const lanRes = await tryQuery('velocidade da porta LAN', Q_AUTOISP_ONU_LAN)
      if (lanRes) {
        for (const r of lanRes.rows) {
          const c = byContract.get(String(r.contract_id))
          if (!c) continue
          // Idem multi-ONU: fica com a MAIOR velocidade negociada, que é a
          // melhor porta disponível ao cliente. 0 = nenhuma porta com link.
          const mbps = r.lan_mbps != null ? Number(r.lan_mbps) : 0
          c.connLanMbps = Math.max(c.connLanMbps ?? 0, mbps)
          hits.lan++
        }
      }
      const cpeRes = await tryQuery('equipamento (TR-069)', Q_AUTOISP_CPE)
      if (cpeRes) {
        for (const r of cpeRes.rows) {
          const c = byContract.get(String(r.contract_id))
          if (!c) continue
          // Só o modelo cru. A geração do Wi-Fi (ac/ax) é derivada dele no
          // motor, em connectionConfig.ts — o de-para mora num lugar só, e um
          // modelo novo aparece na tela como "Modelo não identificado" em vez
          // de exigir um ETL novo.
          // Mais de um CPE no contrato: fica o de PIOR geração do Wi-Fi (decisão
          // do PMO, 25/12/2026). Modelo não identificado não vence um conhecido.
          const model = (r.router_model_name || '').trim()
          const GEN_RANK = { n: 3, ac: 2, ax: 1, bridge: 0, desconhecido: -1 }
          const rank = (m) => (m ? GEN_RANK[wifiGenerationOf(m)] ?? -1 : -2)
          if (rank(model) > rank(c.connCpeModel)) {
            c.connCpeModel = model
            c.connCpeFirmware = (r.firmware_version || '').trim()
          }
          hits.cpe++
        }
      }
      // ── Wi-Fi dentro da casa + saúde do CPE (TR-069) ──
      const wifiRes = await tryQuery('Wi-Fi na casa (TR-069)', Q_AUTOISP_WIFI)
      if (wifiRes) {
        for (const r of wifiRes.rows) {
          const c = byContract.get(String(r.contract_id))
          if (!c) continue
          const rssi = r.rssi_mediano != null ? Number(r.rssi_mediano) : null
          // Multi-CPE no mesmo contrato: fica com o PIOR Wi-Fi mediano — é ele
          // que explica a reclamação, mesma regra da potência óptica.
          if (rssi != null && (c.connWifiRssi == null || rssi < c.connWifiRssi)) {
            c.connWifiRssi = rssi
            c.connWifiWorstRssi = r.pior_rssi != null ? Number(r.pior_rssi) : null
            c.connWifiDevices = r.devices_wifi != null ? Number(r.devices_wifi) : null
            c.connWifiDevices24g = r.devices_24g != null ? Number(r.devices_24g) : null
            c.connWifiDevices5g = r.devices_5g != null ? Number(r.devices_5g) : null
          }
          // Memória e temperatura vêm de quase 100% dos CPEs: fica com o pior
          // (maior) valor entre os equipamentos do contrato.
          const mem = r.cpe_mem_pct != null ? Number(r.cpe_mem_pct) : null
          if (mem != null && mem > 0) c.connCpeMemPct = Math.max(c.connCpeMemPct ?? 0, mem)
          const ctemp = r.cpe_temp_c != null ? Number(r.cpe_temp_c) : null
          if (ctemp != null && ctemp > 0) c.connCpeTempC = Math.max(c.connCpeTempC ?? 0, ctemp)
          hits.wifi++
        }
      }
      console.log(`AutoISP — enlace casado com a base: ${hits.health} ópticos, ${hits.lan} portas LAN, ${hits.cpe} equipamentos, ${hits.wifi} leituras de Wi-Fi/CPE.`)
    } finally { await autoisp.end() }
  } else {
    console.log('ONU (AutoISP): DB_AUTOISP_* ausentes no .env — sinal pulado.')
  }
  // Régua das quedas de PPPoE (decidida com o PMO em 25/12/2026): dias com o
  // evento numa janela de 90 dias — ativo, os 90 dias até a carga; cancelado,
  // os 90 dias ANTES do cancelamento (senão o lift compararia épocas
  // diferentes). Se a janela começa antes de FROM_DATE (início da consulta), o
  // AutoISP não cobre o período e o contrato fica sem leitura (não pontua e
  // fica fora do lift) — zero aí seria falso.
  const ONU_DAY_STATUSES = ['power_fail', 'loss_signal', 'critical', 'warning']
  const ONU_WINDOW = 90
  const ymdShift = (ymd, days) => { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10) }
  const todayBr = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10)
  const applyOnu = (c, hasConnection) => {
    // `clientId` agora é o contrato; o fallback do AutoISP vem por pessoa. Contrato
    // sem conexão (telefonia) não tem ONU: por pessoa, levaria as quedas da
    // internet do mesmo cliente.
    const byContract = c.contractNumber && onuByContract.get(c.contractNumber)
    const m = byContract || (hasConnection && onuByClient.get(c.personId))
    if (!m) return
    c.onuStatusCounts = { ...m }
    const end = c.cancellationDate ? ymdShift(c.cancellationDate, -1) : todayBr
    const start = ymdShift(end, -(ONU_WINDOW - 1))
    if (start < FROM_DATE) return
    const days = (byContract ? onuDaysByContract.get(c.contractNumber) : onuDaysByClient.get(c.personId)) || {}
    c.onuDays90 = Object.fromEntries(ONU_DAY_STATUSES.map((st) => {
      let n = 0
      for (const d of days[st] || []) if (d >= start && d <= end) n++
      return [st, n]
    }))
  }

  // Roda uma query numa conexão própria com statement_timeout maior que o do
  // pool (2 min). Prazo em DB_ELLEVEN_M6_TIMEOUT_MS (padrão 10 min, mínimo 1 min).
  // Em falha devolve { rows: [] } e avisa — não derruba a carga.
  const queryWithOwnTimeout = async (sql, params, label, onFail) => {
    const t0 = Date.now()
    let client
    try {
      client = await pool.connect()
      const ms = Number(process.env.DB_ELLEVEN_M6_TIMEOUT_MS) || 600000
      await client.query(`set statement_timeout = ${Math.max(60000, Math.floor(ms))}`)
      const r = await client.query(sql, params)
      console.log(`  ${label}: ${r.rows.length} linhas em ${((Date.now() - t0) / 1000).toFixed(0)}s`)
      return r
    } catch (e) {
      console.warn(`  ${label}: falhou em ${((Date.now() - t0) / 1000).toFixed(0)}s — ${e.message} (${onFail})`)
      return { rows: [] }
    } finally {
      client?.release(true) // descarta a conexão: não volta ao pool com o prazo alterado
    }
  }

  const [inv, invDias, reneg, trust, monthly, equip, fieldProt, fieldSched, fieldReasons, instProt, instSched, relProt, relDim, netInfra, fieldImprod, instImprod, fieldClientReq, instJourney, umovIndex, supProt] = await Promise.all([
    pool.query(Q_INV_AGG, [contractNumbers]),
    pool.query(Q_INV_DIAS, [contractNumbers]),
    pool.query(Q_RENEG_AGG, [contractNumbers]),
    pool.query(Q_TRUST_AGG, [contractNumbers]),
    pool.query(Q_MONTHLY_OK),
    pool.query(Q_CONN_AGG, [contractNumbers]),
    pool.query(Q_FIELD_PROT, [contractNumbers]),
    pool.query(Q_FIELD_SCHED, [contractNumbers]),
    pool.query(Q_FIELD_REASONS, [contractNumbers]),
    pool.query(Q_INST_PROT, [contractNumbers]),
    pool.query(Q_INST_SCHED, [contractNumbers]),
    pool.query(Q_REL_PROT, [contractNumbers]),
    pool.query(Q_REL_DIM, [contractNumbers]),
    pool.query(Q_NET_INFRA, [contractNumbers]),
    // M6: improdutivas (empresa + chuva). Falha aqui não derruba a carga:
    // o indicador só fica zerado. Conexão própria com prazo maior: no pool o
    // limite é 2 min e, com ~18 queries em paralelo e o banco lento, a de
    // manutenção estourava (01/12/2026: "statement timeout", M6 zerado).
    queryWithOwnTimeout(Q_FIELD_IMPROD, [contractNumbers], 'improdutivas (manutenção)', 'indicador fica zerado'),
    queryWithOwnTimeout(Q_INST_IMPROD, [contractNumbers], 'improdutivas (instalação)', 'indicador fica zerado'),
    // M7: agendamento a pedido do cliente. Query pesada (checklist + relatos);
    // se falhar, a Manutenção pontua como antes do M7.
    (async () => {
      const t0 = Date.now()
      // Conexão própria com prazo maior: o pool corta em 2 min, e esta query lê
      // checklist e relatos de todos os protocolos de manutenção do período.
      let client
      try {
        client = await pool.connect()
        const ms = Number(process.env.DB_ELLEVEN_M7_TIMEOUT_MS) || 900000
        await client.query(`set statement_timeout = ${Math.max(60000, Math.floor(ms))}`)
        const r = await client.query(Q_FIELD_CLIENT_REQ, [contractNumbers])
        console.log(`  pedido do cliente (M7): ${r.rows.length} contratos em ${((Date.now() - t0) / 1000).toFixed(0)}s`)
        return r
      } catch (e) {
        console.warn(`  pedido do cliente (M7): falhou em ${((Date.now() - t0) / 1000).toFixed(0)}s — ${e.message} (Manutenção pontua sem o M7)`)
        return { rows: [] }
      } finally {
        client?.release(true) // descarta a conexão: não volta ao pool com o prazo alterado
      }
    })(),
    // M8/M12: jornada da 1ª instalação. Conexão própria (relatos + patrimônio
    // de todas as 1ªs instalações do período); se falhar, os três trechos ficam
    // neutros e a Instalação pontua sem eles.
    (async () => {
      const t0 = Date.now()
      let client
      try {
        client = await pool.connect()
        const ms = Number(process.env.DB_ELLEVEN_M8_TIMEOUT_MS) || 600000
        await client.query(`set statement_timeout = ${Math.max(60000, Math.floor(ms))}`)
        const r = await client.query(Q_INST_JOURNEY, [contractNumbers])
        console.log(`  jornada da instalação (M8): ${r.rows.length} contratos em ${((Date.now() - t0) / 1000).toFixed(0)}s`)
        return r
      } catch (e) {
        console.warn(`  jornada da instalação (M8): falhou em ${((Date.now() - t0) / 1000).toFixed(0)}s — ${e.message} (trechos neutros)`)
        return { rows: [] }
      } finally {
        client?.release(true)
      }
    })(),
    // A1 do uMov (Data Hub, token em DATAHUB_TOKEN). Sem token ou com falha: null.
    loadUmovIndex(),
    // Suporte: conexão própria, prazo maior; se falhar, o módulo sai vazio e a carga segue.
    queryWithOwnTimeout(Q_SUP_PROT, [contractNumbers], 'suporte (acionamentos remotos)', 'módulo Suporte fica vazio'),
  ])
  // Depois do bloco acima, com o pool livre: com ~20 queries em paralelo, as do
  // fim da fila esperavam mais que o connectionTimeoutMillis (15 s) por uma
  // conexão e falhavam (visto em 09/11/2026: canal de venda vazio na base ativa).
  const [umovSales, commChannel, fieldPrevent, fieldReag, instReag] = await Promise.all([
    // Todas as vendas desde 35 dias antes da janela (o ciclo do uMov vale 30 dias),
    // de qualquer status: regra "um pedido gera uma venda" do SLA BKO.
    pool.query(Q_UMOV_SALES, [umovSalesSince(FROM_DATE)]).catch((e) => {
      console.warn(`  vendas para o uMov (M8): falhou — ${e.message} (cruzamento só com os clientes ativos)`)
      return { rows: [] }
    }),
    // C6: canal de venda (setor do vendedor 1 no CRM). Falha não derruba a carga.
    pool.query(Q_COMM_CHANNEL, [contractNumbers]).catch((e) => {
      console.warn(`  canal de venda (C6): falhou — ${e.message} (indicador fica sem dado)`)
      return { rows: [] }
    }),
    // Preventivos executados (Manutenção, +10 por mês). Falha não derruba a carga.
    pool.query(Q_FIELD_PREVENT, [contractNumbers]).catch((e) => {
      console.warn(`  preventivos (Manutenção): falhou — ${e.message} (indicador fica sem dado)`)
      return { rows: [] }
    }),
    // Reagendamentos sem improdutiva (lê os relatos): conexão própria; falha não derruba a carga.
    queryWithOwnTimeout(Q_FIELD_REAG, [contractNumbers], 'reagendamentos (manutenção)', 'indicador fica zerado'),
    queryWithOwnTimeout(Q_INST_REAG, [contractNumbers], 'reagendamentos (instalação)', 'indicador fica zerado'),
  ])
  console.log(`  vendas para o uMov (M8): ${umovSales.rows.length} · canal de venda (C6): ${commChannel.rows.length} contratos`)
  for (const r of fieldPrevent.rows) {
    const c = byContract.get(String(r.contract_number)); if (!c) continue
    c.preventiveMonths = Number(r.meses)
  }
  console.log(`  preventivos executados (Manutenção): ${fieldPrevent.rows.length} contratos`)
  for (const r of fieldReag.rows) {
    const c = byContract.get(String(r.contract_number)); if (c) c.reagProtocols = Number(r.protocolos)
  }
  for (const r of instReag.rows) {
    const c = byContract.get(String(r.contract_number)); if (c) c.installReagProtocols = Number(r.protocolos)
  }
  console.log(`  reagendamentos sem improdutiva: manutenção ${fieldReag.rows.length} · instalação ${instReag.rows.length} contratos`)

  // Network — infra (PG) de TODA a base × massivas (Maria) por splitter_code,
  // contrato a contrato (RD1, 10/12/2026: antes era por cliente e o contrato
  // somava as massivas dos splitters de todos os contratos do cliente).
  // Ativos: cobertura de referência para o corte do lift dos cancelados.
  const massiveActiveCovered = coveredMonths(massiveRefYm, massiveFirstYm)
  const { withInfra, withMassive } = applyNetworkRows(
    netInfra.rows, byContract, massiveBySplitter, () => massiveRefYm, { firstYm: massiveFirstYm, minCovered: 0 },
  )
  console.log(`Network: ${withInfra}/${clients.length} contratos com infra · ${withMassive} em splitters afetados por massiva.`)

  // X1 — potência relativa à PON: precisa da potência (AutoISP, acima) e da
  // PON (infra do Elleven, logo acima). Só a base ativa.
  {
    const pr = applyPonRelative(clients)
    console.log(`Conexão X1: ${pr.compared} contratos comparados com a PON · ${pr.pons} PONs com leitura · ${pr.fewPeers} com menos de ${PON_MIN_PEERS} vizinhos (neutros).`)
  }

  for (const r of equip.rows) {
    const c = byContract.get(String(r.contract_number)); if (!c) continue
    c.equipment = (r.models || []).filter(Boolean).map((m) => String(m).trim())
  }
  for (const r of fieldProt.rows) {
    const c = byContract.get(String(r.contract_number)); if (!c) continue
    c.protocolCount = Number(r.protocol_count)
    c.slaLateCount = Number(r.sla_late_count)
    // Sem protocolo encerrado (só em aberto) não há leitura de Média de SLA: null, não pontua.
    c.avgSlaDays = r.avg_sla_days != null ? Number(r.avg_sla_days) : null
  }
  // M2: meses de exposição da janela de protocolos (RG-01: de max(contrato,
  // início da janela móvel) até agora).
  // RG-08: referência = dia anterior à carga (fim da janela, inclusive).
  const exposureEnd = activeRefDate()
  const exposureStart = activeWindowStartFor(exposureEnd)
  for (const c of byContract.values()) c.protocolExposureMonths = exposureMonths(c.contractDate, exposureStart, exposureEnd)
  for (const r of fieldClientReq.rows) {
    const c = byContract.get(String(r.contract_number)); if (!c) continue
    c.clientReq = {
      ok: Number(r.pedido_ok), falha: Number(r.pedido_falha), neutro: Number(r.pedido_neutro),
      atrasosPerdoados: Number(r.atrasos_perdoados),
      avgSlaRestante: r.avg_sla_restante != null ? Number(r.avg_sla_restante) : null,
    }
  }
  // Improdutivas por código de motivo (M6 / Instalação): { 'MAN.004': 2, ... }
  for (const r of fieldImprod.rows) {
    const c = byContract.get(String(r.contract_number)); if (!c || !r.codigo) continue
    c.improdCodes[r.codigo] = Number(r.n)
  }
  for (const r of instImprod.rows) {
    const c = byContract.get(String(r.contract_number)); if (!c || !r.codigo) continue
    c.installImprodCodes[r.codigo] = Number(r.n)
  }
  for (const r of fieldSched.rows) {
    const c = byContract.get(String(r.contract_number)); if (!c) continue
    c.scheduleCount = Number(r.schedule_count)
    c.technicians = (r.technicians || []).filter(Boolean).map((t) => String(t).trim())
  }
  for (const r of fieldReasons.rows) {
    const c = byContract.get(String(r.contract_number)); if (!c) continue
    c.reasons = (r.reasons || []).filter(Boolean).map((x) => String(x).trim())
  }
  for (const r of instProt.rows) {
    const c = byContract.get(String(r.contract_number)); if (!c) continue
    c.installProtocols = Number(r.protocol_count)
    c.installSlaLateCount = Number(r.sla_late_count)
    c.installAvgSlaDays = r.avg_sla_days != null ? Number(r.avg_sla_days) : 0
    c.installSaleToScheduleDays = r.sale_to_schedule_days != null ? Number(r.sale_to_schedule_days) : 0
  }
  // C6: canal de venda. Loga os setores crus para pegar setor novo fora da lista.
  {
    const setores = new Map()
    for (const r of commChannel.rows) {
      const c = byContract.get(String(r.contract_number)); if (!c) continue
      c.saleChannel = saleChannelKey(r.setor)
      const k = r.setor ? String(r.setor).trim() : '(vazio)'
      setores.set(k, (setores.get(k) ?? 0) + 1)
    }
    if (commChannel.rows.length) console.log(`  canal de venda (C6): ${[...setores].sort((a, b) => b[1] - a[1]).map(([s, n]) => `${s} ${n}`).join(' · ')}`)
  }
  // M8/M12: trechos da jornada da 1ª instalação (o CPF fica só aqui, não vai ao snapshot)
  {
    const journeys = computeJourneys(instJourney.rows, umovIndex ? createUmovMatcher(umovIndex) : null, umovSales.rows)
    let n = 0, comVenda = 0
    for (const [contrato, j] of journeys) {
      const c = byContract.get(contrato); if (!c) continue
      c.installJourney = j; n++
      if (j.saleHours !== null) comVenda++
    }
    console.log(`  jornada da instalação (M8): ${n} clientes com 1ª instalação no período, ${comVenda} com Venda → cadastro (A1 do uMov)`)
  }
  for (const r of instSched.rows) {
    const c = byContract.get(String(r.contract_number)); if (!c) continue
    c.installScheduleCount = Number(r.schedule_count)
    c.installTechnicians = (r.technicians || []).filter(Boolean).map((t) => String(t).trim())
  }
  for (const r of relProt.rows) {
    const c = byContract.get(String(r.contract_number)); if (!c) continue
    c.relProtocolCount = Number(r.protocol_count)
    c.relRecurrenceDays = r.recurrence_days != null ? Number(r.recurrence_days) : 0
    c.relAvgOverageHours = r.avg_overage_hours != null ? Number(r.avg_overage_hours) : 0
    c.relCancelThreats = Number(r.cancel_threats)
  }
  for (const r of supProt.rows) {
    const c = byContract.get(String(r.contract_number)); if (c) c.support = supportFromRow(r)
  }
  for (const r of relDim.rows) {
    const c = byContract.get(String(r.contract_number)); if (!c) continue
    c.relTypes = (r.protocol_types || []).filter(Boolean).map((x) => String(x).trim())
    c.relAttendants = (r.attendant_names || []).filter(Boolean).map((x) => String(x).trim())
  }

  for (const r of inv.rows) {
    const c = byContract.get(String(r.contract_number)); if (!c) continue
    c.onTimeInvoices = Number(r.on_time_invoices)
    c.lateInvoices = Number(r.late_invoices)
    c.overdueInvoices = Number(r.overdue_invoices)
    c.totalInvoices = Number(r.total_invoices)
  }
  // Financeiro (FIN-01, 26/12/2026): janela da RG-01 — 12 meses fechados + o mês corrente, até a referência
  // fatura pelo vencimento, desbloqueio uma vez por fatura, bloqueio
  // de conta já paga (P-1) anulado. Mesma função na coorte de cancelados.
  applyFinancialRows(byContract, { inv: invDias.rows, trust: trust.rows, reneg: reneg.rows })
  const finComAtraso = clients.filter((c) => c.finWorstLateKey).length
  const finFalhas = clients.reduce((a, c) => a + (c.finTrustFalhas || 0), 0)
  console.log(`Financeiro: ${finComAtraso}/${clients.length} com atraso na janela de 12 meses · ${finFalhas} desbloqueio(s) de bloqueio indevido anulado(s).`)

  for (const c of clients) applyOnu(c, c.netConnections > 0)
  const withOnu = clients.filter((c) => Object.keys(c.onuStatusCounts).length > 0).length
  if (onuByContract.size || onuByClient.size) console.log(`ONU (AutoISP): ${withOnu}/${clients.length} contratos com mudanças de status casadas na base.`)

  const withInv = clients.filter((c) => c.totalInvoices > 0).length
  console.log(`Sinais aplicados: ${withInv}/${clients.length} contratos com faturas no período.`)

  // Remove PII/geo de cada cliente antes de exportar (não usados no front).
  const clientsOut = clients.map((c) => { const o = { ...c }; for (const k of STRIP_FIELDS) delete o[k]; return o })

  // Coorte de CANCELADOS materializada (janela ampla) — a tela de Pontuação
  // Sugerida lê daqui, sem consultar o banco ao vivo. Mesmos campos do ativo
  // (o cohort.mjs já não traz PII).
  const CANCELLED_MONTHS = Number(process.env.CANCELLED_MONTHS) || 24
  const _to = new Date(), _from = new Date(); _from.setMonth(_from.getMonth() - CANCELLED_MONTHS)
  const cancelledFrom = _from.toISOString().slice(0, 10), cancelledTo = _to.toISOString().slice(0, 10)
  let cancelledClients = []
  try {
    const cc = await buildCohort(pool, { cancelled: true, from: cancelledFrom, to: cancelledTo })
    cancelledClients = cc.clients
    // Na coorte de cancelados clientId é a PESSOA. Quem ainda tem contrato não
    // cancelado leva a classificação dele; quem não tem fica pelo contrato.
    for (const c of cancelledClients) c.clientSegment = segmentByPerson.get(c.clientId) ?? c.clientSegment
    console.log(`Cancelados: ${cancelledClients.length} em ${cancelledFrom}..${cancelledTo}${cc.warnings.length ? ` (avisos: ${cc.warnings.join('; ')})` : ''}`)

    // ONU dos cancelados — mesmo mapa do AutoISP, casado por contrato/cliente.
    for (const c of cancelledClients) applyOnu(c)
    const cancWithOnu = cancelledClients.filter((c) => Object.keys(c.onuStatusCounts || {}).length > 0).length
    const cancWithWindow = cancelledClients.filter((c) => c.onuDays90).length
    if (onuByContract.size || onuByClient.size) console.log(`Cancelados/ONU: ${cancWithOnu}/${cancelledClients.length} com mudanças de status · ${cancWithWindow} com a janela de 90 dias coberta.`)

    // Rede dos cancelados — infra via occurrences (histórico, sobrevive ao
    // cancelamento) para TODA a coorte × massivas (MariaDB, já em memória).
    // Mesma lógica do ativo, porém chaveada por contract_number.
    if (cancelledClients.length) {
      const byCancContract = new Map(cancelledClients.filter((c) => c.contractNumber).map((c) => [c.contractNumber, c]))
      const cancContracts = [...byCancContract.keys()]
      try {
        const netC = await pool.query(Q_NET_INFRA_CANCELLED, [cancContracts])
        // Mesma regra dos ativos (por contrato).
        // Janela de 12 meses até o mês do cancelamento.
        // Lift: só entra o cancelado cuja janela cobre pelo menos
        // (cobertura dos ativos − LIFT_TOLERANCE_MONTHS) meses de histórico.
        const cancMinCovered = Math.max(0, massiveActiveCovered - LIFT_TOLERANCE_MONTHS)
        const { withInfra: cWithInfra } = applyNetworkRows(
          netC.rows, byCancContract, massiveBySplitter, (c) => ymOfDate(c.cancellationDate) || massiveRefYm,
          { firstYm: massiveFirstYm, minCovered: cancMinCovered },
        )
        const cCovered = cancelledClients.filter((c) => c.netMassiveCovered && c.netSplitterCode).length
        console.log(`Cancelados/Rede (massivas): ${cCovered} com splitter e janela coberta (≥ ${cancMinCovered} meses de histórico desde ${massiveFirstYm || '—'}) entram no lift.`)
        console.log(`Cancelados/Rede: ${cWithInfra}/${cancelledClients.length} com infra.`)
      } catch (e) { console.warn('Cancelados/Rede: falha —', e.message) }
    }
  } catch (e) { console.warn('Cancelados: falha ao materializar —', e.message) }

  // ── Retiradas × Cancelamentos (nível pessoa) ───────────────────
  // Cruza os protocolos de retirada (wdByContract) com a coorte de cancelados
  // (por contract_number). Enriquece cada cancelado com o status de retirada e
  // materializa: indicadores de recuperação de equipamento + lista de pessoas.
  let wdPeopleFull = [] // lista completa (vai no detalhe servido sob demanda)
  {
    let withWithdrawal = 0, recovered = 0, notRecovered = 0, mrrAtRisk = 0, visitsSum = 0
    const people = []
    for (const c of cancelledClients) {
      const e = c.contractNumber ? wdByContract.get(c.contractNumber) : null
      // Campos de retirada no próprio cancelado (também úteis no perfil de Cancelados)
      c.wdProtocols = e ? e.protocols : 0
      c.wdVisits = e ? e.visits : 0
      c.wdRecovered = e ? e.retrieved > 0 : false
      c.wdTechnicians = e ? [...e.technicians] : []
      c.wdLastDate = e ? e.lastDate : null
      if (!e) continue
      withWithdrawal++
      visitsSum += e.visits
      if (e.retrieved > 0) recovered++
      else { notRecovered++; mrrAtRisk += Number(c.monthlyValue) || 0 }
      people.push({
        name: c.name, contractNumber: c.contractNumber,
        cancellationDate: c.cancellationDate, cancellationMotive: c.cancellationMotive,
        plan: c.plan, city: c.city, monthlyValue: c.monthlyValue,
        notBilled: c.notBilled, corp: c.corp, clientSegment: c.clientSegment, personType: c.personType,
        protocols: e.protocols, visits: e.visits, recovered: e.retrieved > 0,
        technicians: [...e.technicians], lastDate: e.lastDate,
      })
    }
    // Mais recentes primeiro. A lista COMPLETA vai no detalhe (servido sob
    // demanda em /api/withdrawals) — o filtro por período recomputa no cliente.
    people.sort((a, b) => String(b.cancellationDate || '').localeCompare(String(a.cancellationDate || '')))
    wdPeopleFull = people

    // Agregados do período inteiro (default da tela antes de filtrar). window =
    // janela da coorte de cancelados; cancelledTotal = denominador do "% com retirada".
    withdrawals.cancellation = {
      cancelledTotal: cancelledClients.length,
      withWithdrawal,
      recovered,
      notRecovered,
      recoveryRate: withWithdrawal ? recovered / withWithdrawal : 0,
      avgVisits: withWithdrawal ? visitsSum / withWithdrawal : 0,
      mrrAtRisk,
      window: { from: cancelledFrom, to: cancelledTo, months: CANCELLED_MONTHS },
    }
    // A lista de pessoas não vai mais no bloco leve (fica no detalhe).
    withdrawals.people = []
    withdrawals.peopleTotal = people.length
    console.log(`Retiradas/Cancelados: ${withWithdrawal}/${cancelledClients.length} cancelados com retirada · ${recovered} recuperados · ${notRecovered} em risco (R$ ${mrrAtRisk.toLocaleString('pt-BR')}/mês).`)
  }

  // Retiradas: atributos dos filtros por protocolo (ativo ou cancelado).
  {
    const attrs = new Map()
    for (const c of [...cancelledClients, ...clients]) attrs.set(String(c.contractNumber), c)
    for (const p of wdProtocols) {
      const c = attrs.get(p.cn)
      delete p.cn
      if (c) Object.assign(p, { notBilled: c.notBilled, corp: c.corp, clientSegment: c.clientSegment, personType: c.personType })
    }
  }

  const payload = {
    meta: {
      generatedAt: new Date().toISOString(),
      source: 'ELLEVEN / PostgreSQL — dados reais (sem mock)',
      fromDate: FROM_DATE,
      sampleSize: clients.length,
      coverage: FULL ? 'full' : 'sample',
    },
    totals: { clients: Number(t.clients), contracts: Number(t.contracts), mrr: Number(t.mrr) },
    paymentForms: payforms.rows.map((r) => r.title?.trim()).filter(Boolean),
    byCity: byCity.rows.map((r) => ({ city: r.city?.trim() || 'Não informado', contracts: Number(r.contracts), mrr: Number(r.mrr) })),
    monthly: monthly.rows.map((r) => ({ month: r.ym, onTime: Number(r.on_time), late: Number(r.late), overdue: Number(r.overdue) })),
    // Listas distinct para o config comercial ({ value, count })
    commercial: {
      sellers:       commSellers.rows.map((r) => ({ value: String(r.v).trim(), count: Number(r.n) })),
      plans:         commPlans.rows.map((r) => ({ value: String(r.v).trim(), count: Number(r.n) })),
      values:        commValues.rows.map((r) => ({ value: Number(r.v), count: Number(r.n) })),
      cities:        commCities.rows.map((r) => ({ value: String(r.v).trim(), count: Number(r.n) })),
      neighborhoods: commHoods.rows.map((r) => ({ value: String(r.v).trim(), count: Number(r.n) })),
      clientGenders: commCGender.rows.map((r) => ({ value: String(r.v).trim(), count: Number(r.n) })),
      sellerGenders: commSGender.rows.map((r) => ({ value: String(r.v).trim(), count: Number(r.n) })),
    },
    // Connection Engine — modelos de equipamento distintos
    connection: {
      models: connModels.rows.map((r) => ({ value: String(r.v).trim(), count: Number(r.n) })),
    },
    // Field Engine — listas distintas (motivos / técnicos)
    field: {
      reasons: fieldReasonList.rows.map((r) => ({ value: String(r.v).trim(), count: Number(r.n) })),
      technicians: fieldTechList.rows.map((r) => ({ value: String(r.v).trim(), count: Number(r.n) })),
    },
    // Installation Engine — técnicos distintos
    installation: {
      technicians: instTechList.rows.map((r) => ({ value: String(r.v).trim(), count: Number(r.n) })),
    },
    // Relationship Engine — tipos de protocolo / atendentes distintos
    relationship: {
      types: relTypeList.rows.map((r) => ({ value: String(r.v).trim(), count: Number(r.n) })),
      attendants: relAttList.rows.map((r) => ({ value: String(r.v).trim(), count: Number(r.n) })),
    },
    // Network Engine — totais de massivas (MariaDB) + listas distintas de infra
    // (site/concentrador/…) para os índices dinâmicos, derivadas da base ativa.
    network: {
      totalMassives,
      splittersAffected: massiveCodes.length,
      sites: distinctFromClients(clients, (c) => c.netSite),
      concentrators: distinctFromClients(clients, (c) => c.netConcentrator),
      accessPoints: distinctFromClients(clients, (c) => c.netAccessPoint),
      splitters: distinctFromClients(clients, (c) => c.netSplitter),
      slots: distinctFromClients(clients, (c) => c.netSlot),
      pons: distinctFromClients(clients, (c) => c.netPon),
    },
    // Retiradas de equipamento — KPIs/rankings/histograma (base-wide, leve).
    withdrawals,
    // Detalhe cru (protocolos + pessoas) p/ o filtro por período — pesado,
    // excluído do /api/dataset/lists e servido sob demanda em /api/withdrawals.
    withdrawalDetail: { protocols: wdProtocols, people: wdPeopleFull },
    clients: clientsOut,
    // Coorte de cancelados (materializada) + a janela coberta.
    cancelledClients,
    cancelledMeta: { from: cancelledFrom, to: cancelledTo, months: CANCELLED_MONTHS, count: cancelledClients.length },
  }

  mkdirSync(dirname(OUT), { recursive: true })
  const json = JSON.stringify(payload)
  const gz = gzipSync(json, { level: 9 })
  writeFileSync(OUT, gz)
  console.log(`OK — ${clients.length} contratos (${FULL ? 'BASE COMPLETA' : 'amostra'}) · JSON ${(json.length / 1048576).toFixed(1)} MB → gzip ${(gz.length / 1048576).toFixed(1)} MB em ${OUT}`)
} catch (e) {
  console.error('ERRO:', e.message)
  process.exitCode = 1
} finally {
  await pool.end()
}
