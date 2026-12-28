import { describe, expect, it } from 'vitest'
import type { RealClient } from '@/types'
import { cloneDefaultSupportConfig } from './supportConfig'
import { buildSupportEngineData } from './supportEngine'
import { supportFromRow } from './supportRow'

const client = (n: number, cor = 0) => ({
  clientId: `c${n}`, name: 'X', contractNumber: `${n}`, city: 'Y', plan: 'P', monthlyValue: 100,
  protocolExposureMonths: 1,
  support: { contacts: n, contactsCor: cor, contactsIsa: 0, contactsOpen: 0, failures: 0, protocols: [] },
}) as unknown as RealClient

const scoreOf = (n: number) => buildSupportEngineData([client(n)]).scores[0].healthScore

describe('Suporte', () => {
  it('pontua pela média mensal de acionamentos', () => {
    expect([1, 3, 4, 8, 9, 12, 13, 15, 16, 164].map(scoreOf)).toEqual([100, 100, 80, 80, 60, 60, 40, 40, 0, 0])
  })

  it('divide pelos meses de exposição, no máximo 12', () => {
    const at = (n: number, months: number) =>
      buildSupportEngineData([{ ...client(n), protocolExposureMonths: months }]).scores[0].healthScore
    expect([at(30, 10), at(40, 10), at(48, 24), at(3, 0.2)]).toEqual([100, 80, 80, 100])
  })

  it('usa o total das duas equipes para a nota', () => {
    const [s] = buildSupportEngineData([client(5, 3)]).scores
    expect([s.supportCount, s.corCount, s.healthScore]).toEqual([2, 3, 80])
  })

  it('indicador fora do modo manual não pontua', () => {
    const config = cloneDefaultSupportConfig()
    config.indicators.protocolCount.mode = 'ai'
    expect(buildSupportEngineData([client(20)], config).scores[0].healthScore).toBe(100)
  })

  it('converte a linha do banco', () => {
    const s = supportFromRow({
      total: '3', total_cor: '1', total_isa: '1', abertos: '0', falhas: '2',
      protocolos: [{ numero: '10', data: '2026-10-01', equipe: 'cor', tipo: 'T', motivo: null, isa: true, aberto: false, falha: true }],
    })
    expect([s.contacts, s.contactsCor, s.failures]).toEqual([3, 1, 2])
    expect(s.protocols[0]).toMatchObject({ number: '10', team: 'cor', reason: '', isa: true, failure: true })
  })
})
