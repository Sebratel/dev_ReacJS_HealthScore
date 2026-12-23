// Coorte de cancelados — regra de 22/12/2026 (telefonia no total, sem venda de
// operação, sem rádio confirmado nas cidades da operação vendida, cidade/bairro
// pelo endereço do contrato). O SQL em si foi conferido em Postgres com casos de
// teste; aqui ficam travadas as peças que não podem sumir num refactor.
import { describe, it, expect } from 'vitest'
import { getDefaultSql } from '../scripts/queries/registry.mjs'
import { baseRow } from '../scripts/queries/cohort.mjs'

const flat = (id) => getDefaultSql(id).replace(/\s+/g, ' ')

describe('Q_COH_CANCELLED_BASE', () => {
  const sql = flat('Q_COH_CANCELLED_BASE')

  it('telefonia entra e vem marcada no segmento', () => {
    expect(sql).not.toContain('contract_type_id <> 19')
    expect(sql).toContain("case when c.contract_type_id = 19 then 'telefonia' else 'fibra' end segment")
  })

  it('sai contrato duplicado e venda de operação', () => {
    expect(sql).toContain("uec.code not in ('OTR.CAN.006', 'FNC.CAN.020')")
  })

  it('rádio confirmado sai só nas cidades da operação vendida', () => {
    expect(sql).toContain('radio_confirmado as (')
    expect(sql).toContain("pat.title ilike 'ANTENA%'")
    expect(sql).not.toContain("ilike '%ANTENA%'") // pegaria ONU com "4 ANTENAS" no nome
    expect(sql).toContain("in ('triunfo', 'nova santa rita', 'brochier', 'maratá')")
  })

  it('cidade e bairro pelo endereço do contrato, com o cadastro como reserva', () => {
    expect(sql).toContain('left join people_addresses pa on pa.id = c.people_address_id')
    expect(sql).toContain('case when pa.id is not null then pa.city else p.city end city')
    expect(sql).toContain('case when pa.id is not null then pa.neighborhood else p.neighborhood end neighborhood')
  })
})

describe('coorte mensal usa o mesmo endereço', () => {
  for (const id of ['Q_ASOF_CANCEL_MES', 'Q_ASOF_BASE']) {
    it(id, () => {
      expect(flat(id)).toContain('left join people_addresses pa on pa.id = c.people_address_id')
    })
  }
})

describe('baseRow.segment', () => {
  it('telefonia só quando a query marca; o resto é fibra', () => {
    expect(baseRow({ client_id: 1, contract_number: 1, segment: 'telefonia' }).segment).toBe('telefonia')
    expect(baseRow({ client_id: 1, contract_number: 1, segment: 'fibra' }).segment).toBe('fibra')
    expect(baseRow({ client_id: 1, contract_number: 1 }).segment).toBe('fibra')
  })
})
