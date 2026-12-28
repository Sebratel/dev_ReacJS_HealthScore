// ─────────────────────────────────────────────────────────────────────────
// Coorte ao vivo (PostgreSQL ELLEVEN) para a tela de Pontuação Sugerida.
//
// Monta, para uma janela [from, to], os clientes de um coorte no MESMO shape
// que o ETL produz (RealClient), rodando queries GÊMEAS que só diferem no
// filtro de v_status ({{statusFilter}}: cancelados | ativos | todos):
//   - ATIVOS:    c.v_status <> 'Cancelado'  (amostra aleatória, limit)
//   - CANCELADOS:c.v_status  = 'Cancelado'  (cancelados dentro de [from,to])
//
// As queries agora vivem no CATÁLOGO central (scripts/queries/registry.mjs,
// engine 'cancelados', ids Q_COH_*) — visíveis e EDITÁVEIS pela tela de
// Configurações, como todas as outras. Aqui só resolvemos o SQL efetivo
// (override ?? default) via getEffectiveSql(id, { cancelled }) e orquestramos.
//
// Tudo é ancorado em `contracts` (NÃO usa authentication_contracts, que não
// existe para cancelados). Por isso a engine de REDE fica de fora aqui — sua
// infra depende de authentication_contracts. Os campos de rede saem zerados.
//
// Datas entram como parâmetros ($n), nunca interpoladas (à prova de injeção).
// ─────────────────────────────────────────────────────────────────────────
import { applyFinancialRows } from '../fin/financialJoin.mjs'
import { getEffectiveSql } from './index.mjs'
import { NON_BILLED_CONTRACT_TYPES } from './registry.mjs'
import { exposureMonths, windowStartFor } from '../../src/features/field-engine/exposure.ts'
import { computeJourneys, umovSalesSince } from '../sla/journey.mjs'
import { saleChannelKey } from '../../src/features/commercial-engine/commercialConfig.ts'
import { isCorpInsignia, clientSegmentOf } from '../../src/utils/segmentation.ts'
import { loadUmovIndex, createUmovMatcher } from '../sla/umov.mjs'
import { supportFromRow } from '../../src/features/support-engine/supportRow.ts'

// ─── Helpers de mapeamento (mesmos defaults do ETL) ────────────
const toDate = (x) => (x ? new Date(x).toISOString().slice(0, 10) : null)
const arr = (x) => (Array.isArray(x) ? x.filter(Boolean).map((v) => String(v).trim()) : [])
const num = (x) => (x != null ? Number(x) : 0)

export function baseRow(r) {
  return {
    clientId: String(r.client_id),
    name: r.client_name?.trim() || 'Cliente sem nome',
    clientGender: r.client_gender != null ? String(r.client_gender) : '(sem gênero)',
    clientBirth: toDate(r.client_birth),
    seller: r.seller_name?.trim() || '(sem vendedor)',
    sellerGender: r.seller_gender != null ? String(r.seller_gender) : '(sem gênero)',
    sellerBirth: toDate(r.seller_birth),
    sellerAdmitted: toDate(r.seller_admitted),
    contractNumber: r.contract_number != null ? String(r.contract_number) : '',
    contractDate: toDate(r.created_contract),
    cancellationDate: toDate(r.cancellation_date),
    cancellationMotive: r.cancellation_motive != null && String(r.cancellation_motive).trim() ? String(r.cancellation_motive).trim() : null,
    // Código do último evento de cancelamento — classificação estruturada do
    // motivo, preferida ao texto livre acima (ver cancellationMotive.ts).
    cancellationCode: r.cancellation_code != null && String(r.cancellation_code).trim() ? String(r.cancellation_code).trim() : null,
    plan: r.plan_name?.trim() || 'Sem plano',
    monthlyValue: Number(r.selling_price) || 0,
    paymentForm: r.payment_form?.trim() || 'Não informado',
    // C3: cortesia (tipo de contrato não faturado) — mesma regra do ETL, para o lift
    notBilled: NON_BILLED_CONTRACT_TYPES.includes((r.payment_form || '').trim()) || undefined,
    // C4/D7: só o tipo de pessoa (a query não traz o documento)
    personType: r.person_type === 'pf' || r.person_type === 'pj' ? r.person_type : undefined,
    city: r.city?.trim() || 'Não informado',
    neighborhood: r.neighborhood?.trim() || '(s/ bairro)',
    // Segmento do CONTRATO: telefonia = Contrato Telefonia (tipo 19).
    segment: r.segment === 'telefonia' ? 'telefonia' : 'fibra',
    // Filtros (23/12/2026). clientSegment vem do contrato; o ETL troca pela
    // classificação do cliente quando ele ainda tem contrato não cancelado.
    corp: isCorpInsignia(r.insignia_id) || undefined,
    clientSegment: clientSegmentOf(r.segment !== 'telefonia', r.segment === 'telefonia'),
    // sinais (preenchidos abaixo)
    onTimeInvoices: 0, lateInvoices: 0, overdueInvoices: 0, totalInvoices: 0,
    renegotiations: 0, trustReleases: 0,
    equipment: [],
    onuStatusCounts: {},
    protocolCount: 0, scheduleCount: 0, slaLateCount: 0, avgSlaDays: 0, reasons: [], technicians: [], improdCodes: {}, installImprodCodes: {}, preventiveMonths: 0, reagProtocols: 0, installReagProtocols: 0,
    installProtocols: 0, installScheduleCount: 0, installSlaLateCount: 0, installAvgSlaDays: 0,
    installSaleToScheduleDays: 0, installTechnicians: [],
    relProtocolCount: 0, relRecurrenceDays: 0, relAvgOverageHours: 0, relCancelThreats: 0,
    relTypes: [], relAttendants: [],
    // Rede — segurada (sem authentication_contracts p/ cancelados)
    netSite: '', netConcentrator: '', netAccessPoint: '', netSplitter: '', netSplitterCode: '',
    netSlot: '', netPon: '', netMassiveCount: 0, netAvgOfflineMin: 0, netAvgOverageMin: 0,
  }
}

// Roda uma query resiliente: falha de UMA não derruba as demais (SQL não testado
// contra o banco daqui — degradar o indicador é melhor que 500 na tela toda).
async function safeQuery(pool, sql, params, label, warnings) {
  try {
    const r = await pool.query(sql, params)
    return r.rows
  } catch (e) {
    warnings.push(`${label}: ${e.message}`)
    return []
  }
}

// ─── Builder principal ─────────────────────────────────────────
export async function buildCohort(pool, { cancelled, from, to, sampleLimit = 15000 }) {
  const warnings = []
  // SQL efetivo (override ?? default) resolvido para o coorte. {{statusFilter}}
  // vira o predicado de cancelados ou o de ativos, conforme `cancelled`.
  const q = (id) => getEffectiveSql(id, { cancelled })

  const baseSql = q(cancelled ? 'Q_COH_CANCELLED_BASE' : 'Q_COH_ACTIVE_BASE')
  const baseParams = cancelled ? [from, to] : [sampleLimit]
  const base = await pool.query(baseSql, baseParams)

  const byContract = new Map()
  for (const r of base.rows) {
    if (!r.contract_number) continue
    const c = baseRow(r)
    if (!byContract.has(c.contractNumber)) byContract.set(c.contractNumber, c)
  }
  const contractNumbers = [...byContract.keys()]
  if (!contractNumbers.length) return { clients: [], warnings }

  await hydrateSignals(pool, byContract, { from, to, cancelled, warnings })
  return { clients: [...byContract.values()], warnings }
}

// ─── Preenchimento dos sinais ──────────────────────────────────
// Separado de buildCohort para que a coorte RETROATIVA (asOfCohort.mjs) use
// exatamente as mesmas queries e o mesmo mapeamento — se o sinal divergir
// entre as duas, o backtest deixa de comparar a mesma régua e não vale nada.
//
// `to` é o teto da janela de sinal. Passar a data de corte da coorte (e não
// "hoje") é o que impede vazamento: nenhum protocolo, fatura ou renegociação
// criada DEPOIS do desfecho entra na pontuação daquele mês.
export async function hydrateSignals(pool, byContract, { from, to, cancelled, warnings }) {
  const q = (id) => getEffectiveSql(id, { cancelled })
  const contractNumbers = [...byContract.keys()]
  if (!contractNumbers.length) return byContract

  const P = [contractNumbers, from, to]
  const [inv, invDias, reneg, trust, equip, fprot, fsched, freasons, iprot, isched, rprot, rdim, fimprod, iimprod, fclientreq, ijourney, umovIndex, usales, cchannel, sup, fprevent, freag, ireag] = await Promise.all([
    safeQuery(pool, q('Q_COH_INV'), P, 'inv', warnings),
    safeQuery(pool, q('Q_COH_INV_DIAS'), P, 'invDias', warnings),
    safeQuery(pool, q('Q_COH_RENEG'), P, 'reneg', warnings),
    safeQuery(pool, q('Q_COH_TRUST'), P, 'trust', warnings),
    safeQuery(pool, q('Q_COH_EQUIP'), [contractNumbers], 'equip', warnings),
    safeQuery(pool, q('Q_COH_FIELD_PROT'), P, 'fieldProt', warnings),
    safeQuery(pool, q('Q_COH_FIELD_SCHED'), P, 'fieldSched', warnings),
    safeQuery(pool, q('Q_COH_FIELD_REASONS'), P, 'fieldReasons', warnings),
    safeQuery(pool, q('Q_COH_INST_PROT'), P, 'instProt', warnings),
    safeQuery(pool, q('Q_COH_INST_SCHED'), P, 'instSched', warnings),
    safeQuery(pool, q('Q_COH_REL_PROT'), P, 'relProt', warnings),
    safeQuery(pool, q('Q_COH_REL_DIM'), P, 'relDim', warnings),
    safeQuery(pool, q('Q_COH_FIELD_IMPROD'), P, 'fieldImprod', warnings),
    safeQuery(pool, q('Q_COH_INST_IMPROD'), P, 'instImprod', warnings),
    safeQuery(pool, q('Q_COH_FIELD_CLIENT_REQ'), P, 'fieldClientReq', warnings),
    safeQuery(pool, q('Q_COH_INST_JOURNEY'), P, 'instJourney', warnings),
    // A1 do uMov (Data Hub): o ciclo escolhido é sempre anterior ao cadastro, então
    // o dado de hoje não vaza para a coorte retroativa. Sem token: Venda neutra.
    loadUmovIndex(),
    safeQuery(pool, q('Q_UMOV_SALES'), [umovSalesSince(from)], 'umovSales', warnings),
    safeQuery(pool, q('Q_COMM_CHANNEL'), [contractNumbers], 'commChannel', warnings),
    safeQuery(pool, q('Q_COH_SUP'), P, 'support', warnings),
    safeQuery(pool, q('Q_COH_FIELD_PREVENT'), P, 'fieldPrevent', warnings),
    safeQuery(pool, q('Q_COH_FIELD_REAG'), P, 'fieldReag', warnings),
    safeQuery(pool, q('Q_COH_INST_REAG'), P, 'instReag', warnings),
  ])

  const get = (r) => byContract.get(String(r.contract_number))
  for (const r of inv) { const c = get(r); if (!c) continue; c.onTimeInvoices = num(r.on_time_invoices); c.lateInvoices = num(r.late_invoices); c.overdueInvoices = num(r.overdue_invoices); c.totalInvoices = num(r.total_invoices) }
  // Financeiro (FIN-01): janela móvel até o cancelamento (ou o corte da
  // coorte), RG-01 — mesma função da carga dos ativos.
  applyFinancialRows(byContract, { inv: invDias, trust, reneg })
  for (const r of equip) { const c = get(r); if (c) c.equipment = arr(r.models) }
  for (const r of fprot) { const c = get(r); if (!c) continue; c.protocolCount = num(r.protocol_count); c.slaLateCount = num(r.sla_late_count); c.avgSlaDays = num(r.avg_sla_days) }
  // M2: exposição na janela móvel do contrato (RG-01): termina no cancelamento
  // (ou no corte `to`, se vier antes) e começa 12 meses fechados antes do mês
  // corrente, no dia 1º (o mês antigo sai quando o corrente fecha).
  for (const c of byContract.values()) {
    const ymd = (d) => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10)
    const end = c.cancellationDate && ymd(c.cancellationDate) < ymd(to) ? ymd(c.cancellationDate) : ymd(to)
    c.protocolExposureMonths = exposureMonths(c.contractDate, windowStartFor(end), end)
  }
  for (const r of fsched) { const c = get(r); if (!c) continue; c.scheduleCount = num(r.schedule_count); c.technicians = arr(r.technicians) }
  for (const r of freag) { const c = get(r); if (c) c.reagProtocols = num(r.protocolos) }
  for (const r of ireag) { const c = get(r); if (c) c.installReagProtocols = num(r.protocolos) }
  for (const r of fprevent) { const c = get(r); if (c) c.preventiveMonths = num(r.meses) }
  for (const r of fimprod) { const c = get(r); if (c && r.codigo) c.improdCodes[r.codigo] = num(r.n) }
  for (const r of fclientreq) {
    const c = get(r); if (!c) continue
    c.clientReq = {
      ok: num(r.pedido_ok), falha: num(r.pedido_falha), neutro: num(r.pedido_neutro),
      atrasosPerdoados: num(r.atrasos_perdoados),
      avgSlaRestante: r.avg_sla_restante != null ? Number(r.avg_sla_restante) : null,
    }
  }
  for (const r of iimprod) { const c = get(r); if (c && r.codigo) c.installImprodCodes[r.codigo] = num(r.n) }
  for (const r of freasons) { const c = get(r); if (c) c.reasons = arr(r.reasons) }
  for (const r of iprot) { const c = get(r); if (!c) continue; c.installProtocols = num(r.protocol_count); c.installSlaLateCount = num(r.sla_late_count); c.installAvgSlaDays = num(r.avg_sla_days); c.installSaleToScheduleDays = num(r.sale_to_schedule_days) }
  // C6: canal de venda (setor do vendedor 1 no CRM)
  for (const r of cchannel) { const c = get(r); if (c) c.saleChannel = saleChannelKey(r.setor) }
  // M8/M12: trechos da jornada da 1ª instalação (aberta dentro da janela)
  for (const [contrato, j] of computeJourneys(ijourney, umovIndex ? createUmovMatcher(umovIndex) : null, usales)) {
    const c = byContract.get(contrato); if (c) c.installJourney = j
  }
  for (const r of isched) { const c = get(r); if (!c) continue; c.installScheduleCount = num(r.schedule_count); c.installTechnicians = arr(r.technicians) }
  for (const r of rprot) { const c = get(r); if (!c) continue; c.relProtocolCount = num(r.protocol_count); c.relRecurrenceDays = num(r.recurrence_days); c.relAvgOverageHours = num(r.avg_overage_hours); c.relCancelThreats = num(r.cancel_threats) }
  for (const r of sup) { const c = get(r); if (c) c.support = supportFromRow(r) }
  for (const r of rdim) { const c = get(r); if (!c) continue; c.relTypes = arr(r.protocol_types); c.relAttendants = arr(r.attendant_names) }

  return byContract
}
