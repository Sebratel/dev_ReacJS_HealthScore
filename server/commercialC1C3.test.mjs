// C1 (bairro por cidade), C3 (cortesia × pagante) e C6 (canal de venda), decididos em 09/11/2026.
import { describe, it, expect } from 'vitest'
import { getDefaultSql } from '../scripts/queries/registry.mjs'
import { baseRow } from '../scripts/queries/cohort.mjs'
import { DEFAULT_COMMERCIAL_CONFIG, hoodKey, cityOfHoodKey, contractTypeKey, saleChannelKey } from '../src/features/commercial-engine/commercialConfig.ts'
import { buildCommercialEngineData } from '../src/features/commercial-engine/commercialEngine.ts'
import { DESCRIPTORS } from '../src/features/cancellation-profiles/suggestionEngine.ts'

const cfg = (patch) => {
  const c = structuredClone(DEFAULT_COMMERCIAL_CONFIG)
  patch(c.indicators)
  return c
}
const cli = (o) => ({
  clientId: '1', name: 'X', contractNumber: '1', seller: 'V', plan: 'P', monthlyValue: 100, contractDate: '2024-01-01',
  city: 'São Leopoldo', neighborhood: 'Centro', clientGender: '1', sellerGender: '2', clientBirth: null, sellerBirth: null, sellerAdmitted: null, ...o,
})
const score = (c, config) => buildCommercialEngineData([c], config).scores[0]

describe('C1 — bairro é chave cidade + bairro', () => {
  it('chave e cidade da chave, com as fallbacks do ETL', () => {
    expect(hoodKey('Canoas', 'Centro')).toBe('Canoas · Centro')
    expect(hoodKey('', null)).toBe('Não informado · (s/ bairro)')
    expect(cityOfHoodKey('Esteio · São José')).toBe('Esteio')
  })
  it('"Centro" de cidades diferentes tem nota própria', () => {
    const config = cfg((i) => { i.neighborhood.indices = [{ key: 'Canoas · Centro', label: 'Canoas · Centro', points: -8 }, { key: 'São Leopoldo · Centro', label: 'São Leopoldo · Centro', points: 4 }] })
    // D6-3: os dois bairros precisam de 100 clientes ativos para serem avaliados
    const areaBase = ['Canoas', 'São Leopoldo'].flatMap((city) => Array.from({ length: 100 }, (_, i) => cli({ clientId: `${city}-${i}`, city })))
    const sc = (c) => buildCommercialEngineData([c], config, { areaBase }).scores[0]
    expect(sc(cli({ city: 'Canoas' })).indicators.find((x) => x.key === 'neighborhood').points).toBe(-8)
    expect(sc(cli({})).indicators.find((x) => x.key === 'neighborhood').points).toBe(4)
  })
  it('lista do ETL e da sugestão na mesma chave', () => {
    expect(getDefaultSql('Q_COMM_HOODS')).toContain("|| ' · ' ||")
    const d = DESCRIPTORS.find((x) => x.engineKey === 'commercial' && x.indicatorKey === 'neighborhood')
    expect(d.classify(cli({ city: 'Esteio', neighborhood: 'São José' }))).toEqual(['Esteio · São José'])
  })
})

describe('C3 — cortesia × pagante', () => {
  it('índice próprio, começando em 0', () => {
    const ind = DEFAULT_COMMERCIAL_CONFIG.indicators.contractType
    expect(ind.indices.map((i) => [i.key, i.points])).toEqual([['cortesia', 0], ['pagante', 0]])
    expect(score(cli({ notBilled: true }), DEFAULT_COMMERCIAL_CONFIG).healthScore).toBe(score(cli({}), DEFAULT_COMMERCIAL_CONFIG).healthScore)
  })
  it('pontua quando configurado e mostra o tipo', () => {
    const config = cfg((i) => { i.contractType.indices[0].points = 5 })
    const s = score(cli({ notBilled: true }), config)
    const ind = s.indicators.find((x) => x.key === 'contractType')
    expect(ind).toMatchObject({ points: 5, value: 'Cortesia (não faturado)' })
    expect(contractTypeKey({})).toBe('pagante')
  })
  it('coorte de cancelados marca cortesia (para o lift) e a sugestão classifica', () => {
    expect(baseRow({ client_id: 1, contract_number: 9, payment_form: 'Sebratel - Cortesia' }).notBilled).toBe(true)
    expect(baseRow({ client_id: 1, contract_number: 9, payment_form: 'Boleto' }).notBilled).toBe(undefined)
    const d = DESCRIPTORS.find((x) => x.engineKey === 'commercial' && x.indicatorKey === 'contractType')
    expect(d.classify(cli({ notBilled: true }))).toEqual(['cortesia'])
  })
})

describe('C6 — canal de venda pelo setor do vendedor no CRM', () => {
  it('quatro canais; setor vazio ou fora da lista = sem canal', () => {
    expect(['Vendedor Externo', 'vendedor interno ', 'Corporativo', null, 'Supervisor'].map(saleChannelKey))
      .toEqual(['externo', 'interno', 'corporativo', 'sem canal', 'sem canal'])
    expect(DEFAULT_COMMERCIAL_CONFIG.indicators.saleChannel.indices.map((i) => [i.key, i.points]))
      .toEqual([['externo', 0], ['interno', 0], ['corporativo', 0], ['sem canal', 0]])
  })
  it('pontua quando configurado; sem dado (snapshot antigo) não pontua', () => {
    const config = cfg((i) => { i.saleChannel.indices[0].points = -4 })
    const s = score(cli({ saleChannel: 'externo' }), config)
    expect(s.indicators.find((x) => x.key === 'saleChannel')).toMatchObject({ points: -4, value: 'Externo (Vendedor Externo)' })
    expect(score(cli({}), config).indicators.find((x) => x.key === 'saleChannel')).toMatchObject({ points: 0, value: 'n/d' })
  })
  it('query por contrato e sugestão', () => {
    const sql = getDefaultSql('Q_COMM_CHANNEL')
    expect(sql).toContain('pci.person_id = c.seller_1_id')
    expect(sql).toContain('c.contract_number::text = any($1::text[])')
    const d = DESCRIPTORS.find((x) => x.engineKey === 'commercial' && x.indicatorKey === 'saleChannel')
    expect(d.classify(cli({ saleChannel: 'corporativo' }))).toEqual(['corporativo'])
    expect(d.relevant(cli({}))).toBe(false)
  })
})

describe('C4 / D7 — pessoa física × jurídica (só o tipo)', async () => {
  const { personTypeOf } = await import('../src/features/commercial-engine/commercialConfig.ts')
  it('tipo pelo nº de dígitos; vazio = sem dado', () => {
    expect(personTypeOf('012.345.678-90')).toBe('pf')
    expect(personTypeOf('12.345.678/0001-90')).toBe('pj')
    expect(personTypeOf('')).toBe(undefined)
    expect(personTypeOf(null)).toBe(undefined)
  })
  it('índices PF/PJ em 0; pontua quando configurado', () => {
    expect(DEFAULT_COMMERCIAL_CONFIG.indicators.personType.indices.map((i) => [i.key, i.points])).toEqual([['pf', 0], ['pj', 0]])
    const config = cfg((i) => { i.personType.indices[1].points = 3 })
    expect(score(cli({ personType: 'pj' }), config).indicators.find((x) => x.key === 'personType')).toMatchObject({ points: 3, value: 'Pessoa jurídica (CNPJ)' })
    expect(score(cli({}), config).indicators.find((x) => x.key === 'personType').value).toBe('n/d')
  })
  it('coorte traz só o tipo, nunca o documento', () => {
    const sql = getDefaultSql('Q_COH_CANCELLED_BASE')
    expect(sql).toContain('person_type')
    expect(sql).not.toMatch(/p\.tx_id\s+(cpf|cpf_cnpj|tx_id)\b/)
    expect(baseRow({ client_id: 1, contract_number: 9, person_type: 'pj' }).personType).toBe('pj')
    expect(baseRow({ client_id: 1, contract_number: 9 }).personType).toBe(undefined)
    const d = DESCRIPTORS.find((x) => x.engineKey === 'commercial' && x.indicatorKey === 'personType')
    expect(d.classify(cli({ personType: 'pf' }))).toEqual(['pf'])
  })
})
