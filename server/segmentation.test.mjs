// Filtros de segmentação, telefonia/Sebratel Empresas na base e rádio (23/12/2026).
import { describe, it, expect } from 'vitest'
import { getDefaultSql, PHONE_CONTRACT_TYPE_ID, CORP_INSIGNIAS, RADIO_CITIES } from '../scripts/queries/registry.mjs'
import * as seg from '../src/utils/segmentation.ts'
import { baseRow } from '../scripts/queries/cohort.mjs'
import { runEngine, runDashboard } from './engines.mjs'
import { withDefaults } from './engineDefaults.mjs'

const f = (p) => ({ ...seg.EMPTY_SEGMENTATION, ...p })

describe('regras dos filtros', () => {
  const lista = [
    { id: 1, clientSegment: 'fibra', personType: 'pf' },
    { id: 2, clientSegment: 'ambos', personType: 'pj', corp: true },
    { id: 3, clientSegment: 'telefonia', notBilled: true },
  ]
  const ids = (p) => seg.applySegmentation(lista, f(p)).map((c) => c.id)

  it('Todos não recorta', () => expect(ids({})).toEqual([1, 2, 3]))
  it('faturamento', () => {
    expect(ids({ billing: 'faturado' })).toEqual([1, 2])
    expect(ids({ billing: 'nao_faturado' })).toEqual([3])
  })
  it('empresa: sem insígnia é Sebratel', () => {
    expect(ids({ company: 'empresas' })).toEqual([2])
    expect(ids({ company: 'sebratel' })).toEqual([1, 3])
  })
  it('segmento é exclusivo: Fibra não inclui Ambos', () => {
    expect(ids({ segment: 'fibra' })).toEqual([1])
    expect(ids({ segment: 'telefonia' })).toEqual([3])
    expect(ids({ segment: 'ambos' })).toEqual([2])
  })
  it('sem documento só aparece em Todos', () => {
    expect(ids({ person: 'pf' })).toEqual([1])
    expect(ids({ person: 'pj' })).toEqual([2])
  })
  it('classificação do cliente', () => {
    expect(seg.clientSegmentOf(true, false)).toBe('fibra')
    expect(seg.clientSegmentOf(false, true)).toBe('telefonia')
    expect(seg.clientSegmentOf(true, true)).toBe('ambos')
    expect(seg.clientSegmentOf(false, false)).toBe(undefined)
  })
  it('valor desconhecido na requisição é ignorado', () => {
    expect(seg.parseSegmentation({ billing: 'x', segment: 'ambos' })).toEqual(f({ segment: 'ambos' }))
  })
  it('cancelado: segmento pelo contrato e Empresa pela insígnia', () => {
    expect(baseRow({ client_id: 1, contract_number: 1, segment: 'telefonia', insignia_id: 4 }))
      .toMatchObject({ clientSegment: 'telefonia', corp: true })
    expect(baseRow({ client_id: 1, contract_number: 2, segment: 'fibra' })).toMatchObject({ clientSegment: 'fibra' })
  })
})

describe('motores recortam a base antes de pontuar', () => {
  const cli = (id, extra) => ({
    ...baseRow({ client_id: id, contract_number: id, selling_price: 100 }), clientId: String(id), ...extra,
  })
  const clients = [cli(1, { clientSegment: 'fibra' }), cli(2, { clientSegment: 'ambos', corp: true })]
  const configs = withDefaults({})

  it('engine', () => {
    const r = runEngine('commercial', { clients, config: configs.commercial, company: 'empresas' })
    expect(r).toMatchObject({ analyzed: 1, populationTotal: 1, filteredContracts: 1 })
    expect(runEngine('commercial', { clients, config: configs.commercial })).toMatchObject({ analyzed: 2, filteredContracts: null })
  })
  it('dashboard', () => {
    const r = runDashboard(clients, { configs, segment: 'fibra' })
    expect(r.ranking.total).toBe(1)
    expect(r.totals).toEqual({ contracts: 1, mrr: 100 })
    expect(runDashboard(clients, { configs }).totals).toBe(null)
  })
})

describe('SQL', () => {
  it('constantes iguais às do front', () => {
    expect(PHONE_CONTRACT_TYPE_ID).toBe(seg.PHONE_CONTRACT_TYPE_ID)
    expect(CORP_INSIGNIAS).toEqual(seg.CORP_INSIGNIAS)
  })
  it('rádio só nas 4 cidades', () => expect(RADIO_CITIES).toEqual(['triunfo', 'nova santa rita', 'brochier', 'maratá']))
  it('a base inclui contrato sem conexão de telefonia ou Empresas', () => {
    const sql = getDefaultSql('Q_SAMPLE', { full: true }).replace(/\s+/g, ' ')
    expect(sql).toContain('k.contract_type_id = 19 or pp.insignia_id in (1, 4, 5, 6)')
    expect(sql).toContain("k.v_status <> 'Cancelado' and k.v_stage = 'Aprovado'")
  })
})

describe('rádio × fibra pelo equipamento', () => {
  it('conversor de mídia conta como fibra na base e nos cancelados', () => {
    for (const id of ['Q_SAMPLE', 'Q_RADIO_CONTRACTS', 'Q_COH_CANCELLED_BASE']) {
      expect(getDefaultSql(id, { full: true, cancelled: true })).toContain("array['%ONU%', '%CONVERSOR%M_DIA%']")
    }
  })
})

describe('dashboard com módulo vazio no filtro', () => {
  it('módulo sem contratos fica fora da média global', () => {
    const clients = [{ ...baseRow({ client_id: 1, contract_number: 1, selling_price: 100 }), clientId: '1', notBilled: true }]
    const r = runDashboard(clients, { configs: withDefaults({}), billing: 'nao_faturado' })
    const vazios = r.summaries.filter((s) => s.analyzed === 0)
    const comDados = r.summaries.filter((s) => s.analyzed > 0)
    expect(vazios.length).toBeGreaterThan(0)
    expect(r.globalHealth).toBe(Math.round(comDados.reduce((a, s) => a + s.avgHealthScore, 0) / comDados.length))
  })
})
