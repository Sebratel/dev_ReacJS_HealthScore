import { describe, it, expect } from 'vitest'
import { lateKeyOf as etlKey, onTimeKeyOf, applyFinancialRows } from './financialJoin.mjs'
import { lateKeyOf as engineKey } from '../../src/features/financial-engine/financialEngine'

describe('financialJoin (FIN-01)', () => {
  it('a faixa de atraso da carga é a mesma da engine', () => {
    for (const d of [null, 0, -2, 1, 5, 6, 8, 9, 14, 15, 19, 20, 29, 30, 44, 45, 300]) {
      expect(etlKey(d), `dia ${d}`).toBe(engineKey(d))
    }
  })

  it('positivo só para quem não teve atraso', () => {
    expect(onTimeKeyOf({ worstLateDays: 3, paidBefore: 10, paidOnDay: 0 })).toBeNull()
    expect(onTimeKeyOf({ worstLateDays: 0, paidBefore: 10, paidOnDay: 2 })).toBe('ed_antes')
    expect(onTimeKeyOf({ worstLateDays: 0, paidBefore: 2, paidOnDay: 10 })).toBe('ed_no_dia')
  })

  it('aplica as linhas: fatura em aberto pontua pelo atraso até a carga; falha não conta', () => {
    const c = { clientId: 'C1' }
    const byContract = new Map([['C1', c]])
    applyFinancialRows(byContract, {
      inv: [{ contract_number: 'C1', faturas: 3, pior_atraso_dias: 46, pior_aberto_dias: 46, em_aberto: 1, pagas_antes: 2, pagas_no_dia: 0 }],
      trust: [{ contract_number: 'C1', trust_releases: 1, trust_falhas: 1, meses: ['2026-03'] }],
      reneg: [],
    })
    expect(c.finWorstLateKey).toBe('a45p')
    expect(c.finOnTimeKey).toBeNull()
    expect(c.finTrustKey).toBe('ev:t1')
    expect(c.finTrustFalhas).toBe(1)
    expect(c.finRenegKey).toBe('nunca')
  })
})
