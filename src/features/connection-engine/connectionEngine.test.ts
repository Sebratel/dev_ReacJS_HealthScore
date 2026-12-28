import { describe, it, expect } from 'vitest'
import type { RealClient } from '@/types'
import { buildEngineScores, linkKeysOf } from './connectionEngine'
import { cloneDefaultConnectionConfig } from './connectionConfig'

// Cliente mínimo: só o que a engine de conexão lê. Sem nenhum sinal, o score
// tem que ficar em 100 — é o que prova que "sem leitura" não pontua.
const client = (over: Partial<RealClient> = {}): RealClient => ({
  clientId: '1', name: 'Teste', contractNumber: '123', city: 'Serra',
  plan: 'TOP', monthlyValue: 100, equipment: [],
  protocolCount: 0,
  ...over,
} as unknown as RealClient)

const scoreOf = (c: Partial<RealClient>) =>
  buildEngineScores([client(c)], cloneDefaultConnectionConfig())[0]

describe('Wi-Fi na casa (RSSI)', () => {
  it('não pontua quem não tem leitura — "sem RSSI" nunca é "Wi-Fi bom"', () => {
    const s = scoreOf({})
    expect(s.wifiRssi).toBeNull()
    expect(s.healthScore).toBe(100)
    // E o indicador nem aparece no detalhamento, para não sugerir medição.
    expect(s.indicators.find((i) => i.key === 'wifiRssi')).toBeUndefined()
  })

  it('pontua pela MEDIANA, não pelo pior aparelho', () => {
    // Mesma "pior leitura" (−85), medianas opostas. Se a engine olhasse o pior,
    // os dois teriam o mesmo desconto — e o indicador estaria medindo quantos
    // aparelhos a casa tem, não a qualidade do Wi-Fi.
    const casaBoa = scoreOf({ connWifiRssi: -52, connWifiWorstRssi: -85, connWifiDevices: 6 })
    const casaRuim = scoreOf({ connWifiRssi: -83, connWifiWorstRssi: -85, connWifiDevices: 2 })
    expect(casaBoa.healthScore).toBe(100)
    expect(casaRuim.healthScore).toBeLessThan(casaBoa.healthScore)
  })

  it('cai na faixa certa e desconta mais conforme piora', () => {
    expect(linkKeysOf(client({ connWifiRssi: -55 })).wifiRssi).toBe('boa')
    expect(linkKeysOf(client({ connWifiRssi: -64 })).wifiRssi).toBe('aceitavel')
    expect(linkKeysOf(client({ connWifiRssi: -70 })).wifiRssi).toBe('fraca')
    expect(linkKeysOf(client({ connWifiRssi: -74 })).wifiRssi).toBe('ruim')
    expect(linkKeysOf(client({ connWifiRssi: -88 })).wifiRssi).toBe('critica')

    const fraca = scoreOf({ connWifiRssi: -70 })
    const ruim = scoreOf({ connWifiRssi: -74 })
    const critica = scoreOf({ connWifiRssi: -88 })
    expect(ruim.healthScore).toBeLessThan(fraca.healthScore)
    expect(critica.healthScore).toBeLessThan(ruim.healthScore)
  })

  it('mostra mediana, quantidade de aparelhos e o pior no detalhamento', () => {
    const s = scoreOf({ connWifiRssi: -74, connWifiWorstRssi: -88, connWifiDevices: 4 })
    const ind = s.indicators.find((i) => i.key === 'wifiRssi')
    expect(ind?.value).toContain('-74 dBm')
    expect(ind?.value).toContain('4 aparelho(s)')
    expect(ind?.value).toContain('pior -88')
  })
})

describe('Saúde do CPE', () => {
  it('memória alta desconta; memória normal não', () => {
    expect(scoreOf({ connCpeMemPct: 45 }).healthScore).toBe(100)
    expect(scoreOf({ connCpeMemPct: 95 }).healthScore).toBeLessThan(100)
  })

  it('temperatura do CPE é independente da temperatura da ONU', () => {
    // São sinais diferentes: o módulo óptico (onu_infos) e o roteador inteiro
    // (TR-069). Um quente não implica o outro, e ambos podem descontar.
    const soCpe = scoreOf({ connCpeTempC: 70 })
    const soOnu = scoreOf({ connOnuTempC: 70 })
    const ambos = scoreOf({ connCpeTempC: 70, connOnuTempC: 70 })
    expect(soCpe.healthScore).toBeLessThan(100)
    expect(soOnu.healthScore).toBeLessThan(100)
    expect(ambos.healthScore).toBeLessThan(Math.min(soCpe.healthScore, soOnu.healthScore))
  })
})

describe('X1 — potência relativa à PON', () => {
  it('sem comparação com a PON não pontua nem aparece', () => {
    const s = scoreOf({})
    expect(s.ponDeltaDb).toBeNull()
    expect(s.indicators.find((i) => i.key === 'opticalPowerPon')).toBeUndefined()
  })

  it('cai na faixa pelos dB abaixo da mediana; acima da PON é normal', () => {
    expect(linkKeysOf(client({ connPonDeltaDb: 1.5 })).opticalPowerPon).toBe('normal')
    expect(linkKeysOf(client({ connPonDeltaDb: -1.9 })).opticalPowerPon).toBe('normal')
    expect(linkKeysOf(client({ connPonDeltaDb: -3 })).opticalPowerPon).toBe('atencao')
    expect(linkKeysOf(client({ connPonDeltaDb: -5 })).opticalPowerPon).toBe('ruim')
    expect(linkKeysOf(client({ connPonDeltaDb: -8 })).opticalPowerPon).toBe('critica')
  })

  it('soma com a régua absoluta (decisão do PMO, 25/12/2026)', () => {
    const s = scoreOf({ connPonDeltaDb: -8, connPonMedianRx: -20, connPonPeers: 10, connPonKey: 'OLT · 1/1' })
    const ind = s.indicators.find((i) => i.key === 'opticalPowerPon')
    expect(ind?.value).toContain('-8.0 dB vs PON')
    expect(ind?.points).toBeLessThan(0)
    expect(s.healthScore).toBe(100 + (ind?.points ?? 0))
    // Até 2 dB abaixo da PON continua sem desconto.
    expect(scoreOf({ connPonDeltaDb: -1.5, connPonMedianRx: -20, connPonPeers: 10 }).healthScore).toBe(100)
  })
})

describe('Quedas de PPPoE — dias com evento em 90 dias', () => {
  it('sem a janela coberta (onuDays90 ausente) não pontua, mesmo com eventos antigos', () => {
    // Antes: presença desde 01/01 — um evento em fevereiro tirava pontos para sempre.
    const s = scoreOf({ onuStatusCounts: { power_fail: 12, loss_signal: 3 } })
    expect(s.healthScore).toBe(100)
  })

  it('até 2 dias de queda de energia não pontua; daí em diante desconta mais', () => {
    const d = (n: number) => scoreOf({ onuDays90: { power_fail: n, loss_signal: 0, critical: 0, warning: 0 } }).healthScore
    expect(d(0)).toBe(100)
    expect(d(2)).toBe(100)
    expect(d(3)).toBeLessThan(100)
    expect(d(5)).toBeLessThan(d(3))
    expect(d(8)).toBeLessThan(d(5))
    expect(d(15)).toBeLessThan(d(8))
  })

  it('o contrato se recupera quando as quedas param (janela móvel)', () => {
    const antes = scoreOf({ onuStatusCounts: { power_fail: 20 }, onuDays90: { power_fail: 10, loss_signal: 0, critical: 0, warning: 0 } })
    const depois = scoreOf({ onuStatusCounts: { power_fail: 20 }, onuDays90: { power_fail: 0, loss_signal: 0, critical: 0, warning: 0 } })
    expect(antes.healthScore).toBeLessThan(100)
    expect(depois.healthScore).toBe(100)
  })

  it('sinal crítico e alerta são informativos (0 ponto)', () => {
    expect(scoreOf({ onuDays90: { power_fail: 0, loss_signal: 0, critical: 30, warning: 30 } }).healthScore).toBe(100)
  })

  it('mostra os dias no detalhamento', () => {
    const s = scoreOf({ onuDays90: { power_fail: 7, loss_signal: 0, critical: 0, warning: 0 } })
    const ind = s.indicators.find((i) => i.key === 'onuPowerFail')
    expect(ind?.value).toContain('7 dia(s)')
    expect(ind?.points).toBeLessThan(0)
  })
})

describe('Teto do módulo (PMO, 25/12/2026)', () => {
  it('a soma do pior caso de todos os indicadores não passa de 100', () => {
    const cfg = cloneDefaultConnectionConfig()
    const piorCaso = Object.values(cfg.indicators).reduce((soma, ind) => {
      const valores = ind.indices.length ? ind.indices.map((i) => i.points) : [ind.points ?? 0]
      return soma + Math.min(0, ...valores)
    }, 0)
    expect(piorCaso).toBeGreaterThanOrEqual(-100)
  })
})

describe('Temperaturas (revistas em 25/12/2026)', () => {
  it('45 a 55 °C não pontua mais; acima de 55 °C sim', () => {
    expect(scoreOf({ connOnuTempC: 50 }).healthScore).toBe(100)
    expect(scoreOf({ connCpeTempC: 50 }).healthScore).toBe(100)
    expect(scoreOf({ connOnuTempC: 60 }).healthScore).toBeLessThan(100)
    expect(scoreOf({ connCpeTempC: 60 }).healthScore).toBeLessThan(100)
  })
})

describe('Contrato com mais de uma conexão', () => {
  it('não pontua e aparece marcado no detalhamento', () => {
    const ruim = { connRxPower: -31, connWifiRssi: -88, onuDays90: { power_fail: 12, loss_signal: 8, critical: 0, warning: 0 } }
    expect(scoreOf(ruim).healthScore).toBeLessThan(100)
    const multi = scoreOf({ ...ruim, netConnections: 3 })
    expect(multi.healthScore).toBe(100)
    expect(multi.indicators[0].key).toBe('multiConexao')
    expect(multi.indicators[0].value).toContain('3 conexões')
    expect(multi.indicators.every((i) => i.points === 0)).toBe(true)
  })

  it('uma conexão só pontua normalmente', () => {
    expect(scoreOf({ connRxPower: -31, netConnections: 1 }).healthScore).toBeLessThan(100)
  })
})
