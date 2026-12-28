import { describe, it, expect } from 'vitest'
import type { RealClient } from '@/types'
import { buildEngineScores } from './relationshipEngine'
import { cloneDefaultRelationshipConfig } from './relationshipConfig'

// Cliente mínimo: só o que a engine de relacionamento lê.
const client = (over: Partial<RealClient> = {}): RealClient => ({
  clientId: '1', name: 'Teste', contractNumber: '123', city: 'Canoas',
  plan: 'TOP', monthlyValue: 100,
  relProtocolCount: 0, relRecurrenceDays: 0, relAvgOverageHours: 0, relCancelThreats: 0,
  relTypes: [], relAttendants: [],
  ...over,
} as unknown as RealClient)

const scoreOf = (c: Partial<RealClient>) =>
  buildEngineScores([client(c)], cloneDefaultRelationshipConfig())[0]

describe('Relacionamento — contrato sem protocolo', () => {
  it('não pontua: sem leitura fica em 100 (antes fechava em 45)', () => {
    const s = scoreOf({})
    expect(s.healthScore).toBe(100)
    expect(s.factors).toHaveLength(0)
    for (const i of s.indicators) expect(i.points).toBe(0)
  })

  it('quem tem protocolo continua pontuando', () => {
    // 2 protocolos (0), recorrência de 20 dias (−50), atraso médio de 30 h (−25)
    const s = scoreOf({ relProtocolCount: 2, relRecurrenceDays: 20, relAvgOverageHours: 30 })
    expect(s.healthScore).toBe(25)
    // 1 protocolo, 3 anos depois da venda, no prazo: 0 + 0 + 0
    expect(scoreOf({ relProtocolCount: 1, relRecurrenceDays: 1100, relAvgOverageHours: 0 }).healthScore).toBe(100)
  })

  it('ameaça de cancelamento continua valendo', () => {
    const s = scoreOf({ relProtocolCount: 1, relRecurrenceDays: 1100, relCancelThreats: 1 })
    expect(s.healthScore).toBe(70) // 0 − 30 + 0
  })
})

describe('Relacionamento — Qtd. de Protocolos (régua da PMO, 24/12/2026)', () => {
  // 3 anos depois da venda, no prazo: recorrência 0 e SLA 0, só a
  // quantidade pontua.
  const pontos = (n: number) =>
    scoreOf({ relProtocolCount: n, relRecurrenceDays: 1100, relAvgOverageHours: 0 }).healthScore - 100

  it.each([
    [1, 0], [3, 0],
    [4, -10], [8, -10],
    [9, -20], [15, -20],
    [16, -25], [25, -25],
    [26, -30], [60, -30],
  ])('%i protocolos → %i', (n, esperado) => {
    expect(pontos(n)).toBe(esperado)
  })
})

describe('Relacionamento — Satisfação (SLA) (pontos da PMO, 24/12/2026)', () => {
  // 1 protocolo, 3 anos depois da venda: quantidade e recorrência 0, só o SLA pontua.
  const pontos = (h: number) =>
    scoreOf({ relProtocolCount: 1, relRecurrenceDays: 1100, relAvgOverageHours: h }).healthScore - 100

  it.each([
    [0, 0],
    [0.5, -5], [1, -5],
    [1.5, -10], [2, -10],
    [3, -15], [6, -15],
    [12, -20], [24, -20],
    [30, -25], [200, -25],
  ])('atraso médio de %s h → %i', (h, esperado) => {
    expect(pontos(h)).toBe(esperado)
  })
})
