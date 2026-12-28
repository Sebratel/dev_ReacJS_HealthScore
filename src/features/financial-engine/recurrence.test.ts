// ─────────────────────────────────────────────────────────────────────────
// A regra que o Financeiro definiu: recorrente é MÊS CONSECUTIVO.
//
// O caso que motivou tudo: a planilha traz "4 renegociações em 12 meses" como
// eventual (−25) E como recorrente (−50). Contagem e janela são idênticas —
// só o padrão separa, e é ele que estes testes travam.
// ─────────────────────────────────────────────────────────────────────────
import { describe, it, expect } from 'vitest'
import { classifyRecurrence, recurrenceKeyOf, rungOf, eventKeyOf } from './recurrence'
import {
  TRUST_EVENTUAL, TRUST_RECORRENTE, RENEG_EVENTUAL, RENEG_RECORRENTE,
} from './financialConfig'

const RENEG = { eventual: RENEG_EVENTUAL, recorrente: RENEG_RECORRENTE }
const TRUST = { eventual: TRUST_EVENTUAL, recorrente: TRUST_RECORRENTE }

describe('classifyRecurrence', () => {
  it('sem evento nenhum é "nunca", não eventual de zero', () => {
    expect(classifyRecurrence([]).kind).toBe('nunca')
    expect(classifyRecurrence(null).kind).toBe('nunca')
    expect(classifyRecurrence(undefined).kind).toBe('nunca')
  })

  it('meses espalhados são eventuais, por mais que sejam', () => {
    // 4 eventos ao longo de um ano, nunca em meses seguidos.
    const r = classifyRecurrence(['2026-01', '2026-04', '2026-07', '2026-10'])
    expect(r.kind).toBe('eventual')
    expect(r.meses).toBe(4)
    expect(r.maiorSequencia).toBe(1)
  })

  it('dois meses seguidos já é recorrente', () => {
    const r = classifyRecurrence(['2026-03', '2026-04'])
    expect(r.kind).toBe('recorrente')
    expect(r.maiorSequencia).toBe(2)
  })

  it('a virada do ano conta como consecutiva', () => {
    // Dezembro → janeiro é mês seguinte; comparar só o número do mês diria 12 → 1.
    const r = classifyRecurrence(['2025-12', '2026-01'])
    expect(r.kind).toBe('recorrente')
    expect(r.maiorSequencia).toBe(2)
  })

  it('pula um mês e volta: não é consecutivo', () => {
    const r = classifyRecurrence(['2026-01', '2026-03'])
    expect(r.kind).toBe('eventual')
  })

  it('repetição no MESMO mês não cria recorrência', () => {
    // Três desbloqueios na mesma semana são um aperto só.
    const r = classifyRecurrence(['2026-05', '2026-05', '2026-05'])
    expect(r.kind).toBe('eventual')
    expect(r.meses).toBe(1)
  })

  it('ordem de entrada não importa', () => {
    const a = classifyRecurrence(['2026-07', '2026-03', '2026-04'])
    expect(a.kind).toBe('recorrente')
    expect(a.meses).toBe(3)
  })

  it('acha a maior sequência, não a primeira', () => {
    // 01 sozinho, depois 05-06-07 seguidos.
    const r = classifyRecurrence(['2026-01', '2026-05', '2026-06', '2026-07'])
    expect(r.maiorSequencia).toBe(3)
  })
})

describe('regra de 26/12/2026 (FIN-01): eventos por fatura', () => {
  it('renegociação: 2 espalhadas × 2 em meses seguidos', () => {
    const espalhado = eventKeyOf(['2026-02', '2026-06'], 2, RENEG)
    const seguido = eventKeyOf(['2026-02', '2026-03'], 2, RENEG)
    expect(espalhado.key).toBe('ev:n2')   // −3
    expect(seguido.key).toBe('rc:m2')     // −15
  })

  it('eventual pelo NÚMERO de eventos (duas faturas no mesmo mês = 2)', () => {
    expect(eventKeyOf(['2026-05'], 2, TRUST).key).toBe('ev:t2')
    expect(eventKeyOf(['2026-01', '2026-04', '2026-07', '2026-10', '2026-12'], 5, TRUST).key).toBe('ev:t5p')
  })

  it('recorrente pela MAIOR sequência de meses seguidos', () => {
    expect(eventKeyOf(['2026-01', '2026-02', '2026-03'], 3, TRUST).key).toBe('rc:r3_5')
    expect(eventKeyOf(['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'], 6, TRUST).key).toBe('rc:r6_8')
    const doze = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)
    expect(eventKeyOf(doze, 12, TRUST).key).toBe('rc:r12p')
    expect(eventKeyOf(['2026-01', '2026-02', '2026-03', '2026-04'], 4, RENEG).key).toBe('rc:m4p')
  })

  it('nenhum evento é "nunca"', () => {
    expect(eventKeyOf([], 0, TRUST).key).toBe('nunca')
    expect(eventKeyOf(null, 0, RENEG).key).toBe('nunca')
  })

  it('pontos da tabela da PMO', () => {
    expect(TRUST_EVENTUAL.map((d) => d.defaultPoints)).toEqual([-5, -10, -15, -20, -25])
    expect(TRUST_RECORRENTE.map((d) => d.defaultPoints)).toEqual([-5, -10, -15, -20, -25])
    expect(RENEG_EVENTUAL.map((d) => d.defaultPoints)).toEqual([-1, -3, -5, -10])
    expect(RENEG_RECORRENTE.map((d) => d.defaultPoints)).toEqual([-15, -20, -25])
  })
})

describe('escadas', () => {
  it('nunca usou não entra em escada nenhuma', () => {
    const r = recurrenceKeyOf([], TRUST)
    expect(r.key).toBe('nunca')
  })

  it('o degrau sobe e nunca afrouxa', () => {
    for (const escada of [TRUST_EVENTUAL, TRUST_RECORRENTE, RENEG_EVENTUAL, RENEG_RECORRENTE]) {
      for (let m = 2; m <= 20; m++) {
        expect(
          rungOf(escada, m).defaultPoints,
          `degrau ${m} pontua melhor que ${m - 1}`,
        ).toBeLessThanOrEqual(rungOf(escada, m - 1).defaultPoints)
      }
    }
  })

  it('renegociação: recorrente é sempre pior que eventual com a mesma contagem', () => {
    for (let m = 2; m <= 15; m++) {
      expect(rungOf(RENEG_RECORRENTE, m).defaultPoints)
        .toBeLessThan(rungOf(RENEG_EVENTUAL, m).defaultPoints)
    }
  })

  it('confiança (tabela da PMO): recorrente NÃO é mais pesado que eventual — registrado para revisão', () => {
    // 2 desbloqueios em meses seguidos (−5) pesam menos que 2 espalhados (−10).
    expect(rungOf(TRUST_RECORRENTE, 2).defaultPoints).toBeGreaterThan(rungOf(TRUST_EVENTUAL, 2).defaultPoints)
  })
})
