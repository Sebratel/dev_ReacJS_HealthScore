import { describe, it, expect } from 'vitest'
import { horasUteis, horasCorridas, paraMinutos, normalizarData } from '../scripts/sla/horasUteis.mjs'
import { conjuntoFeriados, pascoa } from '../scripts/sla/feriados.mjs'

// Mesmos casos do motor do dashboard comercial (server/test/horasUteis.test.mjs),
// com feriado fixo para não depender do calendário.
const feriados = new Set(['2026-09-07', '2026-12-25'])
const h = (a, b) => horasUteis(a, b, { feriados })

describe('horas úteis do BKO (M8)', () => {
  it('mesmo dia útil, dentro do expediente', () => { expect(h('2026-09-22 09:00:00', '2026-09-22 11:30:00')).toBe(2.5) })
  it('antes das 8h e depois das 21h não contam', () => {
    expect(h('2026-09-22 06:00:00', '2026-09-22 09:00:00')).toBe(1)
    expect(h('2026-09-22 20:00:00', '2026-09-22 23:59:00')).toBe(1)
  })
  it('virada de dia útil', () => { expect(h('2026-09-22 20:00:00', '2026-09-23 09:00:00')).toBe(2) })
  it('dia útil inteiro vale 13 h e sábado 9 h', () => {
    expect(h('2026-09-22 00:00:00', '2026-09-23 00:00:00')).toBe(13)
    expect(h('2026-09-26 00:00:00', '2026-09-27 00:00:00')).toBe(9)
  })
  it('domingo pausa', () => { expect(h('2026-09-26 16:00:00', '2026-09-28 09:00:00')).toBe(2) })
  it('feriado em dia de semana é plantão 8h–17h', () => {
    expect(h('2026-09-07 00:00:00', '2026-09-08 00:00:00')).toBe(9)
    expect(h('2026-09-07 18:00:00', '2026-09-07 20:00:00')).toBe(0)
  })
  it('feriado no domingo segue a regra do domingo', () => {
    expect(horasUteis('2026-09-27 00:00:00', '2026-09-28 00:00:00', { feriados: new Set(['2026-09-27']) })).toBe(0)
  })
  it('fim antes do início é inconsistente (null), não zero', () => {
    expect(h('2026-09-22 10:00:00', '2026-09-22 09:00:00')).toBe(null)
    expect(h(null, '2026-09-22 09:00:00')).toBe(null)
  })
  it('semana cheia: 5 × 13 + 9 + 0 = 74 h', () => { expect(h('2026-09-21 00:00:00', '2026-09-28 00:00:00')).toBe(74) })
  it('virada de ano com o calendário calculado (01/01 é plantão)', () => {
    expect(horasUteis('2025-12-31 20:00:00', '2026-01-02 09:00:00')).toBe(1 + 9 + 1)
  })
  it('calendário calculado: Páscoa, Corpus Christi, Farroupilha e Consciência Negra', () => {
    expect(pascoa(2026)).toBe('2026-04-05')
    const s = conjuntoFeriados('2026', '2026')
    for (const d of ['2026-04-03', '2026-06-04', '2026-09-20', '2026-11-20']) expect(s.has(d)).toBe(true)
  })
  it('formato brasileiro e horas corridas', () => {
    expect(normalizarData('21/09/2026 20:50')).toBe('2026-09-21 20:50:00')
    expect(paraMinutos('2026-01-01 00:01:00') - paraMinutos('2026-01-01 00:00:00')).toBe(1)
    expect(horasCorridas('2026-09-26 16:00:00', '2026-09-28 09:00:00')).toBe(41)
    expect(horasCorridas('2026-09-28 09:00:00', '2026-09-26 16:00:00')).toBe(null)
  })
})
