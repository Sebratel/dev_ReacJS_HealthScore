// ─────────────────────────────────────────────────────────────────────────
// Faixas do Financeiro — tabela da revisão da PMO (26/12/2026, FIN-01), que
// substituiu a da planilha "Ajustes no Health Score".
//
// Trava os cortes porque eles vieram de fora: se alguém mexer num `maxDias`
// sem mexer na planilha, o score passa a dizer outra coisa que o Financeiro
// nunca aprovou. Um teste que falha aqui é uma conversa, não um bug.
// ─────────────────────────────────────────────────────────────────────────
import { describe, it, expect } from 'vitest'
import { lateKeyOf, buildEngineScores } from './financialEngine'
import {
  DEFAULT_FINANCIAL_CONFIG, LATE_RANGES, PAYMENT_METHOD_INDICES,
} from './financialConfig'
import type { RealClient } from '@/types'

const contrato = (over: Partial<RealClient> = {}): RealClient => ({
  clientId: 'C1', personId: '1', name: 'Contrato', clientGender: '(sem gênero)', clientBirth: null,
  seller: '(sem vendedor)', sellerGender: '(sem gênero)', sellerBirth: null, sellerAdmitted: null,
  contractNumber: 'C1', contractDate: '2024-01-01', cancellationDate: null,
  plan: 'Plano', monthlyValue: 100, paymentForm: 'PF - MENSAL - E-MAIL',
  city: 'Cidade', neighborhood: 'Bairro',
  onTimeInvoices: 0, lateInvoices: 0, overdueInvoices: 0, totalInvoices: 0,
  renegotiations: 0, trustReleases: 0, equipment: [], onuStatusCounts: {},
  protocolCount: 0, scheduleCount: 0, slaLateCount: 0, avgSlaDays: 0, reasons: [], technicians: [],
  installProtocols: 0, installScheduleCount: 0, installSlaLateCount: 0, installAvgSlaDays: 0,
  installSaleToScheduleDays: 0, installTechnicians: [],
  relProtocolCount: 0, relRecurrenceDays: 0, relAvgOverageHours: 0, relCancelThreats: 0,
  relTypes: [], relAttendants: [],
  netSite: '', netConcentrator: '', netAccessPoint: '', netSplitter: '', netSplitterCode: '',
  netSlot: '', netPon: '', netMassiveCount: 0, netAvgOfflineMin: 0, netAvgOverageMin: 0,
  ...over,
} as RealClient)

describe('lateKeyOf — dias de atraso na faixa certa', () => {
  it('sem atraso não tem faixa', () => {
    expect(lateKeyOf(null)).toBeNull()
    expect(lateKeyOf(undefined)).toBeNull()
    expect(lateKeyOf(0)).toBeNull()
    expect(lateKeyOf(-3)).toBeNull() // pagou adiantado
  })

  it('cada corte da tabela da PMO cai onde deve', () => {
    expect(lateKeyOf(1)).toBe('a1_5')
    expect(lateKeyOf(5)).toBe('a1_5')
    expect(lateKeyOf(6)).toBe('a6_8')
    expect(lateKeyOf(8)).toBe('a6_8')
    expect(lateKeyOf(9)).toBe('a9_14')
    expect(lateKeyOf(14)).toBe('a9_14')
    expect(lateKeyOf(15)).toBe('a15_19')
    expect(lateKeyOf(19)).toBe('a15_19')
    expect(lateKeyOf(20)).toBe('a20_29')
    expect(lateKeyOf(29)).toBe('a20_29')
    expect(lateKeyOf(30)).toBe('a30_44')
    expect(lateKeyOf(44)).toBe('a30_44')
    expect(lateKeyOf(45)).toBe('a45p')
    expect(lateKeyOf(400)).toBe('a45p')
  })

  it('pontos da tabela da PMO', () => {
    expect(LATE_RANGES.map((r) => r.defaultPoints)).toEqual([-5, -10, -20, -25, -30, -35, -40])
  })

  it('as faixas não deixam buraco nem se sobrepõem', () => {
    // Todo dia de 1 a 60 cai em exatamente uma faixa conhecida.
    const chaves = new Set(LATE_RANGES.map((r) => r.key))
    for (let d = 1; d <= 60; d++) {
      const k = lateKeyOf(d)
      expect(k, `dia ${d} sem faixa`).not.toBeNull()
      expect(chaves.has(k!), `dia ${d} caiu em faixa desconhecida: ${k}`).toBe(true)
    }
  })

  it('a punição nunca afrouxa quando o atraso aumenta', () => {
    const pontos = (d: number) =>
      LATE_RANGES.find((r) => r.key === lateKeyOf(d))!.defaultPoints
    for (let d = 2; d <= 60; d++) {
      expect(pontos(d), `dia ${d} pontua melhor que ${d - 1}`).toBeLessThanOrEqual(pontos(d - 1))
    }
  })
})

describe('pontuação por faixa', () => {
  const pontosDe = (c: RealClient, chave: string) =>
    buildEngineScores([c], DEFAULT_FINANCIAL_CONFIG)[0].indicators.find((i) => i.key === chave)!.points

  it('o atraso pontua pela faixa, não pela quantidade de faturas', () => {
    // Uma fatura com 40 dias de atraso pesa mais que dez com 3 dias.
    const grave = contrato({ finWorstLateDays: 40, finWorstLateKey: lateKeyOf(40), lateInvoices: 1 })
    const leve = contrato({ finWorstLateDays: 3, finWorstLateKey: lateKeyOf(3), lateInvoices: 10 })
    expect(pontosDe(grave, 'overdueBills')).toBeLessThan(pontosDe(leve, 'overdueBills'))
    expect(pontosDe(grave, 'overdueBills')).toBe(-35)
    expect(pontosDe(leve, 'overdueBills')).toBe(-5)
  })

  it('sem leitura de atraso não pontua — ausência de dado não é bom pagamento', () => {
    const semDado = contrato({ finWorstLateDays: null, finWorstLateKey: null })
    expect(pontosDe(semDado, 'overdueBills')).toBe(0)
  })

  it('faturas em dia: +10 antes do vencimento, +5 no dia (só sem atraso, decidido no ETL)', () => {
    const antes = contrato({ finOnTimeKey: 'ed_antes', finPaidBefore: 10, finPaidOnDay: 1 })
    const noDia = contrato({ finOnTimeKey: 'ed_no_dia', finPaidBefore: 1, finPaidOnDay: 10 })
    expect(pontosDe(antes, 'onTimePayments')).toBe(10)
    expect(pontosDe(noDia, 'onTimePayments')).toBe(5)
  })

  it('as formas de pagamento seguem a planilha nos valores negativos', () => {
    for (const [chave, , esperado] of PAYMENT_METHOD_INDICES) {
      const c = contrato({ paymentForm: chave })
      expect(pontosDe(c, 'paymentMethod'), `forma ${chave}`).toBe(esperado)
    }
  })

  it('REGRESSÃO: bônus não pode cancelar punição', () => {
    // O positivo só existe para quem não teve atraso (o ETL não dá a chave de
    // "em dia" a quem atrasou). Com atraso, a nota fica abaixo da do impecável.
    const inadimplente = contrato({
      finWorstLateDays: 45, finWorstLateKey: 'a45p',
      finOnTimeKey: null, finPaidBefore: 5,
      finRenegKey: 'nunca', finTrustKey: 'nunca',
    })
    const impecavel = contrato({
      finWorstLateKey: null, finOnTimeKey: 'ed_antes', finPaidBefore: 5,
      finRenegKey: 'nunca', finTrustKey: 'nunca',
    })
    const [a, b] = buildEngineScores([inadimplente, impecavel], DEFAULT_FINANCIAL_CONFIG)
    expect(a.healthScore, 'inadimplente grave não pode empatar com impecável')
      .toBeLessThan(b.healthScore)
    expect(a.healthScore).toBe(59) // 100 − 40 (atraso) − 1 (Mensal e-mail)
    expect(a.classification).toBe('critical')

    // Só "Faturas em dia" tem ponto positivo.
    for (const ind of Object.values(DEFAULT_FINANCIAL_CONFIG.indicators)) {
      if (ind.key === 'onTimePayments') continue
      for (const i of ind.indices ?? []) {
        expect(i.points, `${ind.key}/${i.key} tem ponto positivo`).toBeLessThanOrEqual(0)
      }
    }
  })

  it('teto de 100 (PMO): a soma do pior caso dos indicadores é −100', () => {
    const pior = (k: string) => Math.min(0, ...(DEFAULT_FINANCIAL_CONFIG.indicators as any)[k].indices.map((i: any) => i.points))
    const soma = ['overdueBills', 'trustReleases', 'renegotiations', 'onTimePayments', 'paymentMethod']
      .reduce((a, k) => a + pior(k), 0)
    expect(soma).toBe(-100)
  })

  it('forma de pagamento fora da planilha fica em zero, não em negativo', () => {
    // 16 formas (Rede Brasil, Telefonia, Cortesia…) não foram decididas.
    // Zero é "não pontua", e é diferente de um palpite.
    const c = contrato({ paymentForm: 'Sebratel - Contrato Corporativo' })
    expect(pontosDe(c, 'paymentMethod')).toBe(0)
  })
})

describe('entrada no módulo (26/12/2026)', () => {
  it('contrato novo com a 1ª fatura ainda não vencida fica fora', async () => {
    const { inFinancialModule } = await import('./financialEngine')
    expect(inFinancialModule(contrato({ totalInvoices: 1, finInvoices: 0 } as any))).toBe(false)
    expect(inFinancialModule(contrato({ totalInvoices: 1, finInvoices: 1 } as any))).toBe(true)
    expect(inFinancialModule(contrato({ totalInvoices: 1, finInvoices: 0, trustReleases: 1 } as any))).toBe(true)
    // como a carga entrega: sem linha de fatura vencida, só as chaves
    expect(inFinancialModule(contrato({ totalInvoices: 1, finTrustKey: 'nunca' } as any))).toBe(false)
    // snapshot antigo, sem finInvoices nem finTrustKey: vale o total emitido
    expect(inFinancialModule(contrato({ totalInvoices: 3 }))).toBe(true)
  })
})
