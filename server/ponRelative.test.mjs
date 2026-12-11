import { describe, it, expect } from 'vitest'
import { applyPonRelative, ponKeyOf, PON_MIN_PEERS } from '../scripts/conn/ponRelative.mjs'

const cli = (rx, over = {}) => ({ connRxPower: rx, netConcentrator: 'OLT-A', netSlot: '1', netPon: '3', ...over })

describe('X1 — potência relativa à PON', () => {
  it('chave da PON exige OLT, slot e porta', () => {
    expect(ponKeyOf(cli(-20))).toBe('OLT-A · 1/3')
    expect(ponKeyOf(cli(-20, { netSlot: '' }))).toBe('')
    expect(ponKeyOf(cli(-20, { netConcentrator: '' }))).toBe('')
  })

  it('compara com a mediana dos vizinhos, sem o próprio cliente', () => {
    const cs = [cli(-20), cli(-21), cli(-22), cli(-23), cli(-29)]
    applyPonRelative(cs)
    const ruim = cs[4]
    expect(ruim.connPonPeers).toBe(4)
    expect(ruim.connPonMedianRx).toBe(-21.5) // mediana de −20, −21, −22, −23
    expect(ruim.connPonDeltaDb).toBe(-7.5)
    // O cliente bom fica acima da PON (delta positivo).
    expect(cs[0].connPonDeltaDb).toBeGreaterThan(0)
  })

  it(`com menos de ${PON_MIN_PEERS} vizinhos fica neutro`, () => {
    const cs = [cli(-20), cli(-21), cli(-22), cli(-29)]
    const r = applyPonRelative(cs)
    expect(r.compared).toBe(0)
    expect(cs[3].connPonDeltaDb).toBeUndefined()
    expect(cs[3].connPonPeers).toBe(3)
  })

  it('sem potência ou sem PON não entra nem na referência', () => {
    const cs = [cli(-20), cli(-20), cli(-20), cli(-20), cli(-26), cli(null), cli(-40, { netPon: '' })]
    applyPonRelative(cs)
    expect(cs[4].connPonPeers).toBe(4)
    expect(cs[4].connPonDeltaDb).toBe(-6)
    expect(cs[5].connPonKey).toBeUndefined()
    expect(cs[6].connPonKey).toBeUndefined()
  })

  it('PONs diferentes não se misturam', () => {
    const a = [-20, -20, -20, -20, -20].map((v) => cli(v))
    const b = [-28, -28, -28, -28, -28].map((v) => cli(v, { netPon: '4' }))
    applyPonRelative([...a, ...b])
    expect(b[0].connPonDeltaDb).toBe(0) // PON fraca inteira: ninguém é punido
  })
})
