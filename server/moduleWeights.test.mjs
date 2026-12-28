import { describe, it, expect } from 'vitest'
import { DEFAULT_MODULE_WEIGHTS as P, EQUAL_MODULE_WEIGHTS as E, MODULE_KEYS, sumWeights, validateWeights, weightedHealth } from '../src/utils/moduleWeights.ts'
import { ENGINE_KEYS } from './engines.mjs'

const itens = (o) => Object.entries(o).map(([key, score]) => ({ key, score }))

describe('pesos dos módulos', () => {
  it('cobre exatamente os módulos existentes e soma 100', () => {
    expect([...MODULE_KEYS].sort()).toEqual([...ENGINE_KEYS].sort())
    expect(sumWeights(P)).toBe(100)
    expect(sumWeights(E)).toBe(100)
  })
  it('reproduz o exemplo da PMO (nota 70)', () => {
    expect(weightedHealth(itens({ financial: 90, support: 60, commercial: 100, installation: 90, field: 70, relationship: 80, network: 70, connection: 50 }), P)).toBe(70)
  })
  it('redistribui o peso quando falta módulo', () => {
    expect(weightedHealth(itens({ financial: 80, commercial: 70, connection: 90, network: 100 }), P)).toBe(89)
  })
  it('pesos iguais reproduzem a média simples', () => {
    expect(weightedHealth(itens({ financial: 80, commercial: 70, connection: 90, network: 100 }), E)).toBe(85)
  })
  it('só módulos com peso 0 caem na média simples', () => {
    expect(weightedHealth(itens({ commercial: 40 }), { ...P, commercial: 0, connection: 30 })).toBe(40)
  })
  it('recusa soma diferente de 100, negativo e chave faltando', () => {
    expect(validateWeights({ ...P, connection: 30 })).toMatch(/105%/)
    expect(validateWeights({ ...P, connection: -5 })).toMatch(/Conexão/)
    const { support, ...sem } = P
    expect(validateWeights(sem)).toMatch(/Suporte/)
  })
})
