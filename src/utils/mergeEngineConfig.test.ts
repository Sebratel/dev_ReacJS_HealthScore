// ─────────────────────────────────────────────────────────────────────────
// Config salva não pode apagar indicador quando a forma muda no código.
//
// O caso real: o Financeiro passou de "presença" (um `points`) para "faixa"
// (`indices`). Toda config gravada antes disso — o localStorage de cada
// usuário e o official-config.json do volume — continuou sem `indices`. Como o
// merge trocava o indicador INTEIRO pelo salvo, a engine procurava a faixa,
// não achava, e o indicador sumia da tela pontuando zero. Sem erro nenhum.
// ─────────────────────────────────────────────────────────────────────────
import { describe, it, expect } from 'vitest'
import { mergeEngineConfig } from './mergeEngineConfig'
import { DEFAULT_RELATIONSHIP_CONFIG } from '@/features/relationship-engine/relationshipConfig'
import { DEFAULT_FINANCIAL_CONFIG } from '@/features/financial-engine/financialConfig'
import { DEFAULT_INSTALLATION_CONFIG } from '@/features/installation-engine/installationConfig'
import { buildEngineScores } from '@/features/financial-engine/financialEngine'
import type { RealClient } from '@/types'

// Como a config do Financeiro era gravada ANTES das faixas.
const CONFIG_ANTIGA = {
  indicators: {
    overdueBills: { key: 'overdueBills', label: 'Faturas Atrasadas', description: '', mode: 'manual', points: -25, query: '' },
    trustReleases: { key: 'trustReleases', label: 'Liberações por Confiança', description: '', mode: 'manual', points: -15, query: '' },
    renegotiations: { key: 'renegotiations', label: 'Renegociações', description: '', mode: 'manual', points: -20, query: '' },
    onTimePayments: { key: 'onTimePayments', label: 'Faturas pagas no prazo', description: '', mode: 'manual', points: 8, query: '' },
    paymentMethod: {
      key: 'paymentMethod', label: 'Forma de Pagamento', description: '', mode: 'manual', points: 0, query: '',
      indices: [
        { key: 'PF - MENSAL - E-MAIL', label: 'PF - MENSAL - E-MAIL', points: -7 },
        { key: 'Sebratel - Contrato Corporativo', label: 'Sebratel - Contrato Corporativo', points: -3 },
      ],
    },
  },
} as never

describe('mergeEngineConfig', () => {
  const merged = mergeEngineConfig(DEFAULT_FINANCIAL_CONFIG, CONFIG_ANTIGA)

  it('a config antiga NÃO apaga as faixas novas', () => {
    for (const chave of ['overdueBills', 'trustReleases', 'renegotiations', 'onTimePayments'] as const) {
      const ind = merged.indicators[chave]
      expect(ind.indices, `${chave} ficou sem faixas`).toBeDefined()
      expect(ind.indices!.length, `${chave} com faixas vazias`).toBeGreaterThan(0)
    }
  })

  it('REGRESSÃO: com config antiga, os indicadores continuam pontuando', () => {
    // Era isto que sumia da tela.
    const c = {
      clientId: 'X', contractNumber: 'X', name: 'X', city: '', neighborhood: '', plan: '',
      monthlyValue: 100, paymentForm: 'PF - MENSAL - E-MAIL',
      onTimeInvoices: 0, lateInvoices: 0, overdueInvoices: 0, totalInvoices: 0,
      renegotiations: 2, trustReleases: 0, equipment: [], onuStatusCounts: {},
      finWorstLateDays: 45, finWorstLateKey: 'a45p',
      finOnTimeKey: null, finRenegKey: 'rc:m2', finTrustKey: 'nunca',
    } as unknown as RealClient

    const [s] = buildEngineScores([c], merged)
    const atraso = s.indicators.find((i) => i.key === 'overdueBills')!
    const reneg = s.indicators.find((i) => i.key === 'renegotiations')!

    expect(atraso.points, 'faixa de atraso não pontuou').toBe(-40)
    expect(reneg.points, 'recorrência não pontuou').toBe(-15)
    expect(s.classification).toBe('critical')
  })

  it('a nota ajustada no salvo sobrevive', () => {
    const pm = merged.indicators.paymentMethod.indices!
    expect(pm.find((i) => i.key === 'PF - MENSAL - E-MAIL')!.points).toBe(-7)
  })

  it('o rótulo e a descrição vêm do CÓDIGO, não do salvo', () => {
    // O salvo tem descrição vazia; a do código explica a regra nova.
    expect(merged.indicators.overdueBills.description).not.toBe('')
    expect(merged.indicators.overdueBills.description).toBe(
      DEFAULT_FINANCIAL_CONFIG.indicators.overdueBills.description,
    )
  })

  it('índice que só existe no salvo é preservado', () => {
    // Formas de pagamento vêm do banco, não do código: descartá-las apagaria
    // notas que alguém ajustou nas 16 formas fora da planilha.
    const pm = merged.indicators.paymentMethod.indices!
    const extra = pm.find((i) => i.key === 'Sebratel - Contrato Corporativo')
    expect(extra, 'forma dinâmica sumiu').toBeDefined()
    expect(extra!.points).toBe(-3)
  })

  it('sem nada salvo, devolve o default intacto', () => {
    expect(mergeEngineConfig(DEFAULT_FINANCIAL_CONFIG, null)).toBe(DEFAULT_FINANCIAL_CONFIG)
    expect(mergeEngineConfig(DEFAULT_FINANCIAL_CONFIG, undefined)).toBe(DEFAULT_FINANCIAL_CONFIG)
  })

  it('faixa fixa que saiu do código não volta pelo salvo', () => {
    // Qtd. de Protocolos do Relacionamento trocou de régua em 24/12/2026. A
    // config gravada antes tem as faixas antigas: elas não podem aparecer na
    // tela, e a nota delas não pode cair nas faixas novas.
    const salvo = {
      indicators: {
        protocolCount: {
          key: 'protocolCount', label: 'Qtd. de Protocolos', dynamic: false, mode: 'manual',
          indices: [
            { key: '1-5', label: '1 a 5 protocolos', points: -10 },
            { key: '6-10', label: '6 a 10 protocolos', points: -22 },
            { key: '11-20', label: '11 a 20 protocolos', points: -35 },
            { key: '21+', label: '21+ protocolos', points: -50 },
          ],
        },
      },
    }
    const m = mergeEngineConfig(DEFAULT_RELATIONSHIP_CONFIG, salvo as never)
    const keys = m.indicators.protocolCount.indices.map((i) => i.key)
    expect(keys).toEqual(['0-3', '4-8', '9-15', '16-25', '26+'])
    expect(m.indicators.protocolCount.indices.map((i) => i.points)).toEqual([0, -10, -20, -25, -30])
  })

  it('faixa fixa mantém a nota ajustada quando a chave continua', () => {
    const salvo = {
      indicators: {
        protocolCount: {
          key: 'protocolCount', label: 'Qtd. de Protocolos', dynamic: false, mode: 'manual',
          indices: [{ key: '4-8', label: '4 a 8 protocolos', points: -12 }],
        },
      },
    }
    const m = mergeEngineConfig(DEFAULT_RELATIONSHIP_CONFIG, salvo as never)
    expect(m.indicators.protocolCount.indices.find((i) => i.key === '4-8')!.points).toBe(-12)
  })
  it('índice travado por regra (locked) ignora o ponto salvo — chuva na Instalação', () => {
    const salvo = { indicators: { improdutive: { mode: 'manual', indices: [
      { key: 'INST.004', label: 'x', points: -5 }, { key: 'INST.017', label: 'x', points: -7 },
    ] } } }
    const m = mergeEngineConfig(DEFAULT_INSTALLATION_CONFIG, salvo as never)
    const idx = m.indicators.improdutive.indices
    expect(idx.find((i) => i.key === 'INST.004')!.points).toBe(0)
    expect(idx.find((i) => i.key === 'INST.004')!.locked).toBeTruthy()
    expect(idx.find((i) => i.key === 'INST.017')!.points).toBe(-7)
  })
})
