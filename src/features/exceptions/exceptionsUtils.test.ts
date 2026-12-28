import { describe, it, expect } from 'vitest'
import { semaforo, montarCsv } from './exceptionsUtils'
import type { Caso } from './exceptionsApi'

describe('painel de exceções — tela', () => {
  it('semáforo pela meta', () => {
    expect(semaforo(2, 2)).toBe('verde')
    expect(semaforo(2.4, 2)).toBe('amarelo')
    expect(semaforo(3, 2)).toBe('vermelho')
    expect(semaforo(3, null)).toBeNull()
  })
  it('CSV neutraliza fórmula', () => {
    const caso = { cliente: '=1+1', data: '2026-12-10', severidade: 'alta', modulo: 'field', regra: 'x' } as Caso
    expect(montarCsv([caso], [], { field: 'Manutenção' })).toContain(`"'=1+1"`)
  })
})
