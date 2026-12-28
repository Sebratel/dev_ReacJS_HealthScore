// COM-02 (Tempo de Contrato mês a mês até 36+) e COM-03 (D6-3: Cidade e Bairro
// só com 100 clientes ativos ou mais), decididos pela PMO em 25/12/2026.
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_COMMERCIAL_CONFIG, CONTRACT_AGE_RANGES, contractAgeBucket, MIN_AREA_CLIENTS, areaEligibility,
} from '../src/features/commercial-engine/commercialConfig.ts'
import { buildCommercialEngineData } from '../src/features/commercial-engine/commercialEngine.ts'
import { buildSuggestions } from '../src/features/cancellation-profiles/suggestionEngine.ts'
import { mergeEngineConfig } from '../src/utils/mergeEngineConfig.ts'

const cli = (o) => ({
  clientId: '1', name: 'X', contractNumber: '1', seller: 'V', plan: 'P', monthlyValue: 100, contractDate: '2020-01-01',
  city: 'Canoas', neighborhood: 'Centro', clientGender: '1', sellerGender: '2', clientBirth: null, sellerBirth: null, sellerAdmitted: null, ...o,
})
const muitos = (n, o, pref = 'c') => Array.from({ length: n }, (_, i) => cli({ clientId: `${pref}${i}`, personId: `p${pref}${i}`, contractNumber: `${pref}${i}`, ...o }))
const pts = (score, key) => score.indicators.find((x) => x.key === key).points

describe('COM-02 — Tempo de Contrato mês a mês até 36+', () => {
  it('37 faixas: 0 a 1 mês … 35 a 36 meses e 36 meses ou mais', () => {
    expect(CONTRACT_AGE_RANGES).toHaveLength(37)
    expect(CONTRACT_AGE_RANGES[0]).toMatchObject({ key: 'lf0', label: '0 a 1 mês' })
    expect(CONTRACT_AGE_RANGES[35]).toMatchObject({ key: 'lf35', label: '35 a 36 meses' })
    expect(CONTRACT_AGE_RANGES[36]).toMatchObject({ key: 'lf36+', label: '36 meses ou mais' })
  })
  it('meses completos caem na faixa do mês', () => {
    expect(contractAgeBucket(0).key).toBe('lf0')
    expect(contractAgeBucket(1).key).toBe('lf1')
    expect(contractAgeBucket(35).key).toBe('lf35')
    expect(contractAgeBucket(36).key).toBe('lf36+')
    expect(contractAgeBucket(200).key).toBe('lf36+')
  })
  it('pontos padrão = sugestão do estudo de Lifetime (D6)', () => {
    const p = Object.fromEntries(CONTRACT_AGE_RANGES.map((r) => [r.key, r.defaultPoints]))
    expect([p.lf0, p.lf1, p.lf2, p.lf3, p.lf4, p.lf5, p.lf6]).toEqual([0, 0, -20, -20, -15, -10, -10])
    expect([p.lf7, p.lf10, p.lf11, p.lf12, p.lf13, p.lf16]).toEqual([-5, -5, -10, -10, -5, -5])
    expect([p.lf17, p.lf22, p.lf23, p.lf29, p.lf30, p.lf35, p['lf36+']]).toEqual([0, 0, 4, 4, 7, 7, 8])
    const valores = CONTRACT_AGE_RANGES.map((r) => r.defaultPoints)
    expect(Math.min(...valores)).toBe(-20)
    expect(Math.max(...valores)).toBe(8)
  })
  it('a régua antiga gravada é descartada no merge (faixa fixa)', () => {
    const salvo = { indicators: { contractAge: { mode: 'manual', indices: [{ key: '0-3m', label: '0 a 3 meses', points: -45 }, { key: '5y+', label: '5+ anos', points: 6 }] } } }
    const m = mergeEngineConfig(DEFAULT_COMMERCIAL_CONFIG, salvo)
    expect(m.indicators.contractAge.indices).toHaveLength(37)
    expect(m.indicators.contractAge.indices.some((i) => i.key === '0-3m')).toBe(false)
  })
})

describe('COM-03 — D6-3: Cidade e Bairro só com 100 clientes ativos', () => {
  const config = structuredClone(DEFAULT_COMMERCIAL_CONFIG)
  config.indicators.contractAge.indices.forEach((i) => { i.points = 0 })
  config.indicators.city.indices = [{ key: 'Canoas', label: 'Canoas', points: -13 }, { key: 'Esteio', label: 'Esteio', points: 4 }]
  config.indicators.neighborhood.indices = [{ key: 'Canoas · Centro', label: 'Canoas · Centro', points: -8 }]

  it(`com ${MIN_AREA_CLIENTS} clientes pontua; com ${MIN_AREA_CLIENTS - 1}, não`, () => {
    const base = [...muitos(MIN_AREA_CLIENTS, { city: 'Canoas' }, 'a'), ...muitos(MIN_AREA_CLIENTS - 1, { city: 'Esteio' }, 'b')]
    const d = buildCommercialEngineData(base, config)
    const canoas = d.scores.find((s) => s.city === 'Canoas')
    const esteio = d.scores.find((s) => s.city === 'Esteio')
    expect(pts(canoas, 'city')).toBe(-13)
    expect(pts(canoas, 'neighborhood')).toBe(-8)
    expect(pts(esteio, 'city')).toBe(0)
    expect(esteio.indicators.find((x) => x.key === 'city').value).toContain('não avaliado')
  })
  it('conta titulares distintos, não contratos', () => {
    // 150 contratos de 50 clientes: abaixo do mínimo
    const base = Array.from({ length: 150 }, (_, i) => cli({ clientId: `k${i}`, personId: `t${i % 50}`, contractNumber: `k${i}` }))
    expect(areaEligibility(base).cities.has('Canoas')).toBe(false)
  })
  it('a amostra vem da base inteira (areaBase), não do recorte', () => {
    const base = muitos(MIN_AREA_CLIENTS, { city: 'Canoas' })
    const recorte = base.slice(0, 3)
    expect(pts(buildCommercialEngineData(recorte, config).scores[0], 'city')).toBe(0)
    expect(pts(buildCommercialEngineData(recorte, config, { areaBase: base }).scores[0], 'city')).toBe(-13)
  })
  it('Pontuação Sugerida não sugere nota para cidade abaixo do mínimo', () => {
    const ativos = [...muitos(MIN_AREA_CLIENTS, { city: 'Canoas' }, 'a'), ...muitos(40, { city: 'Esteio' }, 'b')]
    const cancelados = [...muitos(30, { city: 'Canoas' }, 'x'), ...muitos(20, { city: 'Esteio' }, 'y')]
    const vazio = ['paymentForms', 'sellers', 'plans', 'planValues', 'neighborhoods', 'clientGenders', 'sellerGenders', 'models', 'reasons', 'fieldTechnicians', 'installTechnicians', 'relTypes', 'attendants', 'netSites', 'netConcentrators', 'netAccessPoints', 'netSplitters', 'netSlots', 'netPons']
    const lists = { ...Object.fromEntries(vazio.map((k) => [k, []])), cities: [{ key: 'Canoas', label: 'Canoas' }, { key: 'Esteio', label: 'Esteio' }] }
    const r = buildSuggestions(ativos, cancelados, lists, { skipEngines: ['financial', 'connection', 'network', 'field', 'installation', 'relationship'] })
    const cidade = r.flat.find((f) => f.engineKey === 'commercial' && f.indicatorKey === 'city')
    expect(cidade.indices.find((i) => i.indexKey === 'Canoas').enough).toBe(true)
    expect(cidade.indices.find((i) => i.indexKey === 'Esteio').enough).toBe(false)
    expect(cidade.indices.find((i) => i.indexKey === 'Esteio').suggestedPoints).toBeNull()
  })
})
