import { describe, it, expect } from 'vitest'
import { applyNetworkRows } from '../scripts/net/networkJoin.mjs'

const contrato = (n) => ({ contractNumber: n, netMassiveCount: 0, netAvgOfflineMin: 0, netAvgOverageMin: 0 })
const linha = (contract_number, splitter_code, over = {}) => ({
  contract_number, splitter_code, site: 'SITE', concentrator: 'OLT', access_point: 'AP',
  splitter: `SPL-${splitter_code}`, slot: 1, pon: 2, ...over,
})

describe('Rede — massivas por contrato (RD1)', () => {
  // Splitter A: 1 massiva, 238 min fora, sem atraso. Splitter B: 135 massivas, 60 min, 30 min de atraso.
  const massivas = new Map([
    ['A', { count: 1, offline: 238, overage: 0 }],
    ['B', { count: 135, offline: 60, overage: 30 }],
  ])

  it('cada contrato do mesmo cliente fica só com o próprio splitter', () => {
    const c1 = contrato('100'), c2 = contrato('200')
    const byContract = new Map([['100', c1], ['200', c2]])
    applyNetworkRows([linha(100, 'A'), linha(200, 'B')], byContract, massivas)
    expect(c1.netMassiveCount).toBe(1)
    expect(c1.netAvgOfflineMin).toBe(238)
    expect(c1.netAvgOverageMin).toBe(0)
    expect(c1.netSplitterCode).toBe('A')
    expect(c2.netMassiveCount).toBe(135)
    expect(c2.netSplitterCode).toBe('B')
  })

  it('contrato com duas autenticações soma os próprios splitters (offline ponderado, atraso médio simples)', () => {
    const c = contrato('300')
    const r = applyNetworkRows([linha('300', 'A'), linha('300', 'B')], new Map([['300', c]]), massivas)
    expect(c.netMassiveCount).toBe(136)
    expect(c.netAvgOfflineMin).toBe(Math.round((238 * 1 + 60 * 135) / 136))
    expect(c.netAvgOverageMin).toBe(30)
    expect(c.netSplitterCode).toBe('A') // infra exibida = primeira linha
    expect(r).toEqual({ withInfra: 1, withMassive: 1 })
  })

  it('splitter repetido conta uma vez; sem massiva ou sem splitter fica zerado; contrato fora da carga é ignorado', () => {
    const c1 = contrato('400'), c2 = contrato('500')
    const byContract = new Map([['400', c1], ['500', c2]])
    const r = applyNetworkRows(
      [linha('400', 'A'), linha('400', 'A'), linha('500', null, { site: '' }), linha('999', 'B')],
      byContract, massivas,
    )
    expect(c1.netMassiveCount).toBe(1)
    expect(c2.netMassiveCount).toBe(0)
    expect(c2.netSplitterCode).toBe('')
    expect(r).toEqual({ withInfra: 1, withMassive: 1 })
  })
})
