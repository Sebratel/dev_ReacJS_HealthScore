import { describe, it, expect } from 'vitest'
import { applyNetworkRows, windowMonths, ymShift, coveredMonths } from '../scripts/net/networkJoin.mjs'
import { massiveEventMatches, massiveEventKey } from '../src/features/network-engine/networkConfig.ts'

const contrato = (n, extra = {}) => ({ contractNumber: n, netMassiveCount: 0, netAvgOfflineMin: 0, netAvgOverageMin: 0, ...extra })
const linha = (contract_number, splitter_code, over = {}) => ({
  contract_number, splitter_code, site: 'SITE', concentrator: 'OLT', access_point: 'AP',
  splitter: `SPL-${splitter_code}`, slot: 1, pon: 2, ...over,
})
const mes = (count, offlineSum = 0, overageSum = 0, overageN = 0) => ({ count, offlineSum, overageSum, overageN })
const REF = '2026-12'
const ref = () => REF

describe('Janela de meses', () => {
  it('vira o ano e lista 12 meses do mais recente para o mais antigo', () => {
    expect(ymShift('2026-01', -1)).toBe('2025-12')
    expect(ymShift('2026-12', 1)).toBe('2027-01')
    const w = windowMonths('2026-12')
    expect(w).toHaveLength(12)
    expect(w[0]).toBe('2026-12')
    expect(w[11]).toBe('2026-01')
  })
})

describe('Rede — massivas por contrato (RD1) e janela de 12 meses', () => {
  // Splitter A: 1 massiva em dez/26 (238 min, no prazo).
  // Splitter B: 3 massivas em nov/26 (60 min cada, 2 atrasadas somando 60 min) e 5 em nov/25 (fora da janela).
  const massivas = new Map([
    ['A', new Map([['2026-12', mes(1, 238)]])],
    ['B', new Map([['2026-11', mes(3, 180, 60, 2)], ['2025-11', mes(5, 500, 500, 5)]])],
  ])

  it('cada contrato do mesmo cliente fica só com o próprio splitter, só dentro da janela', () => {
    const c1 = contrato('100'), c2 = contrato('200')
    applyNetworkRows([linha(100, 'A'), linha(200, 'B')], new Map([['100', c1], ['200', c2]]), massivas, ref)
    expect(c1.netMassiveCount).toBe(1)
    expect(c1.netMassiveMonths[0]).toBe(1)
    expect(c1.netAvgOfflineMin).toBe(238)
    expect(c1.netAvgOverageMin).toBe(0)
    expect(c1.netMassiveRefYm).toBe('2026-12')
    expect(c2.netMassiveCount).toBe(3) // as 5 de nov/25 ficam fora
    expect(c2.netMassiveMonths[1]).toBe(3)
    expect(c2.netAvgOfflineMin).toBe(60)
    expect(c2.netAvgOverageMin).toBe(30) // 60 min ÷ 2 atrasadas
  })

  it('contrato com duas autenticações soma os próprios splitters', () => {
    const c = contrato('300')
    const r = applyNetworkRows([linha('300', 'A'), linha('300', 'B')], new Map([['300', c]]), massivas, ref)
    expect(c.netMassiveCount).toBe(4)
    expect(c.netMassiveMonths.slice(0, 2)).toEqual([1, 3])
    expect(c.netAvgOfflineMin).toBe(Math.round((238 + 180) / 4))
    expect(c.netSplitterCode).toBe('A') // infra exibida = primeira linha
    expect(r).toEqual({ withInfra: 1, withMassive: 1 })
  })

  it('cancelado usa a janela até o mês do cancelamento', () => {
    const c = contrato('600', { cancellationDate: '2026-03-10' })
    applyNetworkRows([linha('600', 'B')], new Map([['600', c]]), massivas, (x) => x.cancellationDate.slice(0, 7))
    // Janela abr/25–mar/26: pega as 5 de nov/25, não as de nov/26.
    expect(c.netMassiveCount).toBe(5)
    expect(c.netMassiveMonths[4]).toBe(5)
  })

  it('splitter repetido conta uma vez; sem massiva ou sem splitter fica zerado; contrato fora da carga é ignorado', () => {
    const c1 = contrato('400'), c2 = contrato('500')
    const r = applyNetworkRows(
      [linha('400', 'A'), linha('400', 'A'), linha('500', null, { site: '' }), linha('999', 'B')],
      new Map([['400', c1], ['500', c2]]), massivas, ref,
    )
    expect(c1.netMassiveCount).toBe(1)
    expect(c2.netMassiveCount).toBe(0)
    expect(c2.netSplitterCode).toBe('')
    expect(r).toEqual({ withInfra: 1, withMassive: 1 })
  })
})

describe('Cobertura do histórico (corte do lift dos cancelados)', () => {
  // Histórico desde abr/2026; carga em dez/2026 → ativos com 9 meses cobertos.
  it('conta os meses da janela a partir do 1º mês do histórico', () => {
    expect(coveredMonths('2026-12', '2026-04')).toBe(9)
    expect(coveredMonths('2026-11', '2026-04')).toBe(8)
    expect(coveredMonths('2026-03', '2026-04')).toBe(0)
    expect(coveredMonths('2027-06', '2026-04')).toBe(12)
  })

  it('cancelado entra no lift só com cobertura mínima; sem histórico não há corte', () => {
    const massivas = new Map([['A', new Map([['2026-05', mes(1)]])]])
    const nov = contrato('700', { cancellationDate: '2026-11-03' })
    const mar = contrato('701', { cancellationDate: '2026-03-20' })
    const refC = (x) => x.cancellationDate.slice(0, 7)
    applyNetworkRows([linha('700', 'A'), linha('701', 'A')], new Map([['700', nov], ['701', mar]]), massivas, refC,
      { firstYm: '2026-04', minCovered: 8 })
    expect(nov.netMassiveCovered).toBe(true)
    expect(mar.netMassiveCovered).toBe(false)
    const semHist = contrato('702', { cancellationDate: '2026-03-20' })
    applyNetworkRows([linha('702', 'A')], new Map([['702', semHist]]), massivas, refC)
    expect(semHist.netMassiveCovered).toBe(true)
  })
})

describe('Conexões por contrato (marcação de mais de uma conexão)', () => {
  it('conta autenticações distintas, sem repetir pela porta do splitter', () => {
    const c1 = contrato('400'), c2 = contrato('500')
    applyNetworkRows([
      linha(400, 'A', { auth_id: 1 }), linha(400, 'A', { auth_id: 1 }), linha(400, 'B', { auth_id: 2 }),
      linha(500, 'A', { auth_id: 9 }),
    ], new Map([['400', c1], ['500', c2]]), new Map(), ref)
    expect(c1.netConnections).toBe(2)
    expect(c2.netConnections).toBe(1)
  })
})

// [0] = mês de referência, [11] = 11 meses antes.
const m = (...pares) => { const a = Array(12).fill(0); for (const [i, n] of pares) a[i] = n; return a }

describe('Tabela de eventos de massiva (PMO, 26/12/2026) — vale a pior linha', () => {
  const casos = [
    ['nunca teve', m(), 'none', 0],
    ['1 há 2 meses', m([2, 1]), 'ev1-6m', -5],
    ['1 há 8 meses', m([8, 1]), 'old', 0],
    ['2 em 6 meses, sem recorrência', m([0, 1], [3, 1]), 'ev2-6m', -10],
    ['3 em 9 meses, sem recorrência', m([0, 1], [3, 1], [7, 1]), 'ev3-9m', -15],
    ['4 em 12 meses, sem recorrência', m([0, 1], [3, 1], [7, 1], [10, 1]), 'ev4-12m', -20],
    ['5 em 12 meses, sem recorrência', m([0, 1], [2, 1], [4, 1], [7, 1], [10, 1]), 'ev5-12m', -25],
    ['2 no mesmo mês', m([5, 2]), 'rec-same', -15],
    ['2 meses seguidos', m([3, 1], [4, 1]), 'rec-2m', -20],
    ['3 meses seguidos', m([0, 1], [1, 1], [2, 1]), 'rec-3m', -25],
    ['4 meses seguidos', m([1, 1], [2, 1], [3, 1], [4, 1]), 'rec-4m', -30],
    ['5 meses seguidos', m([0, 1], [1, 1], [2, 1], [3, 1], [4, 1]), 'rec-5m', -35],
    ['8 meses seguidos', m([0, 1], [1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 1], [7, 1]), 'rec-6m', -40],
    ['2 espalhadas (fev e set)', m([3, 1], [10, 1]), 'ev1-6m', -5],
    ['2 espalhadas, ambas há mais de 6 meses', m([7, 1], [10, 1]), 'spread-12m', -5],
    ['2 seguidas + 5 no ano: vale a pior (−25)', m([0, 1], [1, 1], [4, 1], [7, 1], [10, 1]), 'ev5-12m', -25],
  ]
  for (const [nome, meses, chave, pontos] of casos) {
    it(nome, () => {
      const k = massiveEventKey(meses)
      expect(k).toBe(chave)
      expect(massiveEventMatches(meses)).toContain(chave)
    })
  }

  it('sem leitura de meses é tratado como nenhuma massiva', () => {
    expect(massiveEventKey(undefined)).toBe('none')
  })

  it('a pior linha segue os pontos da config em vigor', () => {
    // Se a PMO deixar "mesmo mês" mais pesado que "2 em 6 meses", a escolha acompanha.
    const meses = m([0, 2])
    expect(massiveEventKey(meses)).toBe('rec-same')
    const pts = { 'ev1-6m': -5, 'ev2-6m': -50, 'rec-same': -15, 'spread-12m': -5 }
    expect(massiveEventKey(meses, (k) => pts[k] ?? 0)).toBe('ev2-6m')
  })
})
