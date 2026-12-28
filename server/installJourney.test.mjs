// Jornada da 1ª instalação (itens M8 e M12, decididos em 06/11/2026):
// Venda → cadastro (uMov, horas úteis, meta 1 h), Cadastro → agendamento (BKO,
// horas úteis, meta 12 h), Agendamento → alocação (horas corridas, média fixa
// de 44 h). Só a 1ª instalação do contrato; trecho sem dado fica neutro.
import { describe, it, expect } from 'vitest'
import { getDefaultSql } from '../scripts/queries/registry.mjs'
import { computeJourneys, channelOf, umovSalesSince, isEarly, turnoOf } from '../scripts/sla/journey.mjs'
import { buildUmovIndex, createUmovMatcher, fetchDataset, loadUmovIndex, _resetUmovCache, normalizarCpf } from '../scripts/sla/umov.mjs'
import { DEFAULT_INSTALLATION_CONFIG, DELIVERY_REF_HOURS } from '../src/features/installation-engine/installationConfig.ts'
import { buildInstallationEngineData } from '../src/features/installation-engine/installationEngine.ts'
import { DESCRIPTORS as ENGINE_DEFS } from '../src/features/cancellation-profiles/suggestionEngine.ts'

const norm = (s) => s.replace(/\s+/g, ' ')

// ── uMov: cruzamento com as regras do SLA BKO ──
const tarefa = (id, cpf, envio, extra = {}) => ({ id_tarefa: id, vendedor: 'Ana', cpf_cnpj: cpf, ultimo_envio: envio, ...extra })
const ciclo = (id, cpf, primeiro, ultimo, ultimaTarefa, extra = {}) => ({
  id_ciclo: id, cpf_cnpj_norm: cpf, nome_cliente: '•••', vendedor_primeiro_envio: 'Ana',
  primeiro_input: primeiro, ultimo_input: ultimo, ultima_analise: null, tarefa_ultimo_envio: ultimaTarefa, ...extra,
})

describe('uMov (A1)', () => {
  it('A1 = último envio do CPF entre o 1º envio do ciclo e o cadastro', () => {
    const idx = buildUmovIndex(
      [tarefa(1, '123.456.789-01', '2026-10-05 08:00:00'), tarefa(2, '12345678901', '2026-10-05 10:00:00'), tarefa(3, '12345678901', '2026-10-06 10:00:00')],
      [ciclo('c1', '12345678901', '2026-10-05 08:00:00', '2026-10-06 10:00:00', 3)],
    )
    const a1 = createUmovMatcher(idx)({ cpf: '12345678901', criadoEm: '2026-10-05 11:00:00', externo: true })
    expect(a1.a1).toBe('2026-10-05 10:00:00')
  })
  it('CPF com zeros à esquerda e teste fora', () => {
    expect(normalizarCpf('012.345.678-90')).toBe('01234567890')
    const idx = buildUmovIndex([], [ciclo('t', '1', '2026-10-01 08:00:00', null, null, { vendedor_primeiro_envio: 'Vendedor Teste 1' })])
    expect(idx.ciclos).toBe(0)
  })
  it('ciclo > 30 dias antes do cadastro, reprovado sem reenvio ou já usado ficam sem A1', () => {
    const idx = buildUmovIndex(
      [tarefa(9, '22222222222', '2026-10-01 09:00:00', { aprovado_em: '01/10/2026 10:00', motivo_reprovacao: 'RG ilegível' })],
      [
        ciclo('velho', '11111111111', '2026-08-01 08:00:00', '2026-08-01 08:00:00', null),
        ciclo('rep', '22222222222', '2026-10-01 09:00:00', '2026-10-01 09:00:00', 9),
        ciclo('ok', '33333333333', '2026-10-01 09:00:00', '2026-10-01 09:00:00', null),
      ],
    )
    const m = createUmovMatcher(idx)
    expect(m({ cpf: '11111111111', criadoEm: '2026-10-05 10:00:00', externo: true }).motivo).toMatch(/antigo/)
    expect(m({ cpf: '22222222222', criadoEm: '2026-10-02 10:00:00', externo: true }).motivo).toMatch(/reprovado/)
    expect(m({ cpf: '33333333333', criadoEm: '2026-10-01 10:00:00', externo: true }).a1).toBe('2026-10-01 09:00:00')
    // 2ª venda do mesmo CPF > 24 h depois: o pedido já gerou a 1ª
    expect(m({ cpf: '33333333333', criadoEm: '2026-10-03 10:00:00', externo: true }).motivo).toMatch(/outra venda/)
    expect(m({ cpf: null, criadoEm: '2026-10-03 10:00:00', externo: true }).motivo).toMatch(/sem CPF/)
  })
  it('Data Hub: token no cabeçalho, paginação até o total', async () => {
    const calls = []
    const fake = async (url, opts) => {
      calls.push({ url, token: opts.headers['X-Api-Token'] })
      const offset = Number(new URL(url).searchParams.get('offset'))
      const rows = offset === 0 ? Array.from({ length: 5000 }, (_, i) => ({ i })) : [{ i: 5000 }]
      return { ok: true, json: async () => ({ total: 5001, rows }) }
    }
    const rows = await fetchDataset('umovme-ciclos-bko', { token: 'dhub_x', fetchImpl: fake })
    expect(rows.length).toBe(5001)
    expect(calls.length).toBe(2)
    expect(calls.every((c) => c.token === 'dhub_x' && !c.url.includes('token='))).toBe(true)
  })
  it('sem DATAHUB_TOKEN: índice nulo (Venda neutra), sem derrubar a carga', async () => {
    _resetUmovCache()
    expect(await loadUmovIndex({ env: {} })).toBe(null)
    _resetUmovCache()
  })
})

// ── Jornada ──
const linha = (o) => ({
  contract_number: '100', protocolo: '1800010', canal: 'Vendedor Externo', cpf: '33333333333',
  contrato_criado: '2026-10-01 10:00:00', aberto: '2026-10-01 10:00:05',
  agendamento: '2026-10-01 15:00:00', primeira_alocacao: '2026-10-03 09:00:00', ...o,
})

describe('jornada da 1ª instalação', () => {
  const idx = buildUmovIndex([tarefa(1, '33333333333', '2026-10-01 09:30:00')], [ciclo('ok', '33333333333', '2026-10-01 09:30:00', '2026-10-01 09:30:00', 1)])

  it('externa com A1: os três trechos', () => {
    const j = computeJourneys([linha({})], createUmovMatcher(idx)).get('100')
    expect(j).toMatchObject({ protocol: '1800010', channel: 'externo', oldContract: false, saleHours: 0.5, bkoHours: 5, installHours: 42 })
  })
  it('venda interna: Venda neutra; sem dado do uMov também', () => {
    expect(computeJourneys([linha({ canal: 'Vendedor Interno' })], createUmovMatcher(idx)).get('100')).toMatchObject({ saleHours: null, saleNote: 'venda interna' })
    expect(computeJourneys([linha({})], null).get('100')).toMatchObject({ saleHours: null, saleNote: 'sem dado do uMov', bkoHours: 5 })
    expect(channelOf(null)).toBe('sem canal')
  })
  it('venda cancelada antes de agendar fica com o ciclo: a refeita > 24 h depois não herda o envio', () => {
    const vendas = [{ contract_number: '99', canal: 'Vendedor Externo', cpf: '33333333333', contrato_criado: '2026-10-01 09:45:00' }]
    const j = computeJourneys([linha({ contrato_criado: '2026-10-02 12:00:00', aberto: '2026-10-02 12:00:05', agendamento: '2026-10-02 15:00:00' })], createUmovMatcher(idx), vendas).get('100')
    expect(j).toMatchObject({ saleHours: null, saleNote: 'sem A1: envio no uMov já gerou outra venda' })
    // sem a venda anterior na lista, o envio seria herdado
    expect(computeJourneys([linha({ contrato_criado: '2026-10-02 12:00:00' })], createUmovMatcher(idx)).get('100').saleHours).not.toBe(null)
    expect(umovSalesSince('2026-01-01')).toBe('2025-11-27')
  })
  it('contrato antigo (> 24 h): BKO desde a abertura do protocolo, Venda neutra', () => {
    const j = computeJourneys([linha({ contrato_criado: '2025-11-25 15:36:00', aberto: '2026-10-01 10:00:00' })], createUmovMatcher(idx)).get('100')
    expect(j).toMatchObject({ oldContract: true, saleHours: null, bkoHours: 5 })
  })
  it('em aberto ou sem alocação (telefonia): Instalação neutra', () => {
    expect(computeJourneys([linha({ primeira_alocacao: null })]).get('100')).toMatchObject({ installHours: null, installNote: 'sem alocação do patrimônio' })
    expect(computeJourneys([linha({ agendamento: null })]).get('100')).toMatchObject({ bkoHours: null, installHours: null, installNote: 'sem agendamento' })
  })
})

// ── Pontuação ──
const base = {
  clientId: 'i', name: 'I', contractNumber: '1', city: 'C', plan: 'P', monthlyValue: 100, contractDate: '2026-10-01',
  installProtocols: 1, installScheduleCount: 1, installSlaLateCount: 0, installAvgSlaDays: 9, installSaleToScheduleDays: 9, installTechnicians: [],
}
const score = (c) => buildInstallationEngineData([c], DEFAULT_INSTALLATION_CONFIG).scores[0]
const pts = (s, k) => s.indicators.find((i) => i.key === k)?.points
const journey = (o) => ({ protocol: '1', channel: 'externo', oldContract: false, saleHours: null, saleNote: null, bkoHours: null, installHours: null, installNote: null, ...o })

describe('pontuação da Instalação', () => {
  it('Média de SLA e Venda → Agenda saíram; os três trechos entraram', () => {
    const keys = Object.keys(DEFAULT_INSTALLATION_CONFIG.indicators)
    expect(keys).not.toContain('avgSla')
    expect(keys).not.toContain('saleToSchedule')
    expect(keys).toEqual(expect.arrayContaining(['saleToRegister', 'bkoTime', 'deliveryTime', 'slaOverdue']))
    expect(DELIVERY_REF_HOURS).toBe(44)
  })
  it('sem jornada: só o SLA (0 atraso = 0), trechos neutros', () => {
    const s = score(base)
    expect(s.healthScore).toBe(100)
    expect(pts(s, 'bkoTime')).toBe(0)
    expect(s.indicators.find((i) => i.key === 'bkoTime').value).toMatch(/sem 1ª instalação/)
  })
  it('faixas: dentro da meta/média 0; acima pontua negativo (0/−5/−10/−15, PMO 27/12/2026)', () => {
    const s = score({ ...base, installSlaLateCount: 1, installJourney: journey({ saleHours: 0.5, bkoHours: 13, installHours: 90 }) })
    expect(pts(s, 'saleToRegister')).toBe(0)
    expect(pts(s, 'bkoTime')).toBe(-5)
    expect(pts(s, 'deliveryTime')).toBe(-15)
    expect(pts(s, 'slaOverdue')).toBe(-10)
    expect(s.healthScore).toBe(100 + 0 - 5 - 15 - 10)
    expect(score({ ...base, installJourney: journey({ installHours: 44 }) }).indicators.find((i) => i.key === 'deliveryTime').points).toBe(0)
    expect(score({ ...base, installJourney: journey({ bkoHours: 24.1 }) }).indicators.find((i) => i.key === 'bkoTime').points).toBe(-15)
  })
  it('trecho null é neutro e a tela mostra o motivo', () => {
    const s = score({ ...base, installJourney: journey({ saleNote: 'venda interna', bkoHours: 2, installNote: 'sem alocação do patrimônio' }) })
    expect(pts(s, 'saleToRegister')).toBe(0)
    expect(pts(s, 'deliveryTime')).toBe(0)
    expect(s.indicators.find((i) => i.key === 'saleToRegister').value).toBe('— (venda interna)')
    expect(s.indicators.find((i) => i.key === 'bkoTime').value).toBe('2,0 h úteis')
  })
  it('sugestão (lift) classifica só quem tem o trecho', () => {
    const d = ENGINE_DEFS.find((x) => x.engineKey === 'installation' && x.indicatorKey === 'deliveryTime')
    expect(d.relevant({ ...base })).toBe(false)
    expect(d.classify({ ...base, installJourney: journey({ installHours: 50 }) })).toEqual(['1-1.5x'])
  })
})

// ── SQL ──
describe('SQL da jornada e do prazo (M12)', () => {
  it('1ª instalação do contrato: distinct on por contrato, qualquer tipo ATV, sem cancelado', () => {
    const sql = norm(getDefaultSql('Q_INST_JOURNEY'))
    expect(sql).toContain('select distinct on (c.id)')
    expect(sql).toContain('order by c.id, a.created, a.id')
    expect(sql).toContain("it.code like 'ATV%'")
    expect(sql).not.toContain('it.active')
    expect(sql).toContain('ai.incident_status_id is distinct from 8')
    expect(sql).toContain('patrimony_packing_list_items')
    expect(sql).toContain("r.description ilike '%turno%'")
  })
  it('coorte: agendamento e alocação só até o fim da janela (sem vazamento)', () => {
    const sql = norm(getDefaultSql('Q_COH_INST_JOURNEY'))
    expect(sql).toContain('r.beginning_date < ($3::date + 1)')
    expect(sql).toContain('plis.created < ($3::date + 1)')
    expect(sql).toContain("c.v_status <> 'Cancelado'")
  })
  it('vendas para o uMov: todos os status, desde $1', () => {
    const sql = norm(getDefaultSql('Q_UMOV_SALES'))
    expect(sql).toContain('c.created >= $1::date')
    expect(sql).not.toContain('v_status')
    expect(sql).not.toContain('incident_status_id')
  })
  it('prazo da instalação até a alocação; o da manutenção não muda', () => {
    for (const id of ['Q_INST_PROT', 'Q_COH_INST_PROT']) expect(getDefaultSql(id)).toContain('patrimony_packing_list_items')
    for (const id of ['Q_FIELD_PROT', 'Q_COH_FIELD_PROT']) expect(getDefaultSql(id)).not.toContain('patrimony_packing_list_items')
  })
})

// ── Antecipado (PMO, 27/12/2026): 1º agendamento × 1ª alocação, por turno ──
describe('antecipado', () => {
  it('turno pelo horário: manhã < 12 h, tarde < 18 h', () => {
    expect(turnoOf('2027-01-10 09:00:00')).toBe(1)
    expect(turnoOf('2027-01-10 14:00:00')).toBe(2)
    expect(turnoOf('2027-01-10 19:00:00')).toBe(3)
  })
  it('agendado 10/01 tarde, alocado 10/01 9 h = antecipado; mesmo turno ou depois, não', () => {
    expect(isEarly('2027-01-10 09:00:00', '2027-01-10|2')).toBe(true)
    expect(isEarly('2027-01-09 16:00:00', '2027-01-10|1')).toBe(true)
    expect(isEarly('2027-01-10 16:59:57', '2027-01-10|2')).toBe(false)
    expect(isEarly('2027-01-10 10:00:00', '2027-01-10|1')).toBe(false)
    expect(isEarly('2027-01-11 08:00:00', '2027-01-10|2')).toBe(false)
    expect(isEarly(null, '2027-01-10|2')).toBe(false)
    expect(isEarly('2027-01-10 09:00:00', null)).toBe(false)
  })
  it('computeJourneys leva a 1ª reserva e o antecipado', () => {
    const j = computeJourneys([linha({ primeira_alocacao: '2026-10-03 09:00:00', agenda_1a: '2026-10-03|2' })]).get('100')
    expect(j).toMatchObject({ firstSlot: '2026-10-03|2', early: true })
    expect(computeJourneys([linha({})]).get('100')).toMatchObject({ firstSlot: null, early: false })
  })
  it('SQL: 1ª reserva da agenda pela reserved_date, como data|turno; a coorte limita pela data de corte', () => {
    for (const id of ['Q_INST_JOURNEY', 'Q_COH_INST_JOURNEY']) {
      const sql = norm(getDefaultSql(id))
      expect(sql).toContain("to_char(sx.slot_date, 'YYYY-MM-DD') || '|' || sx.shift")
      expect(sql).toContain('order by sx.reserved_date, sx.begin_date limit 1) agenda_1a')
    }
    expect(norm(getDefaultSql('Q_COH_INST_JOURNEY'))).toContain('sx.reserved_date < ($3::date + 1)')
  })
  it('SLA: sem atraso e antecipado = +10; com atraso vale o atraso', () => {
    const early = journey({ early: true })
    expect(pts(score({ ...base, installJourney: early }), 'slaOverdue')).toBe(10)
    expect(pts(score({ ...base, installJourney: journey({ early: false }) }), 'slaOverdue')).toBe(0)
    expect(pts(score({ ...base, installSlaLateCount: 1, installJourney: early }), 'slaOverdue')).toBe(-10)
    expect(DEFAULT_INSTALLATION_CONFIG.indicators.slaOverdue.indices.find((i) => i.key === 'antecipado').points).toBe(10)
  })
  it('Pontuação Sugerida classifica o antecipado na faixa própria', () => {
    const d = ENGINE_DEFS.find((x) => x.engineKey === 'installation' && x.indicatorKey === 'slaOverdue')
    expect(d.classify({ ...base, installJourney: journey({ early: true }) })).toEqual(['antecipado'])
    expect(d.classify({ ...base, installSlaLateCount: 1, installJourney: journey({ early: true }) })).toEqual(['1'])
    expect(d.indicesOf().map((i) => i.key)).toContain('antecipado')
  })
})
