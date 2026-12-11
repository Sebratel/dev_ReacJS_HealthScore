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

  it('quem tem protocolo continua pontuando como antes', () => {
    // 2 protocolos (−10), recorrência de 20 dias (−50), atraso médio de 30 h (−45)
    const s = scoreOf({ relProtocolCount: 2, relRecurrenceDays: 20, relAvgOverageHours: 30 })
    expect(s.healthScore).toBe(0)
    // 1 protocolo, 3 anos depois da venda, no prazo: −10 + 0 + 5
    expect(scoreOf({ relProtocolCount: 1, relRecurrenceDays: 1100, relAvgOverageHours: 0 }).healthScore).toBe(95)
  })

  it('ameaça de cancelamento continua valendo', () => {
    const s = scoreOf({ relProtocolCount: 1, relRecurrenceDays: 1100, relCancelThreats: 1 })
    expect(s.healthScore).toBe(65) // −10 − 30 + 5
  })
})
