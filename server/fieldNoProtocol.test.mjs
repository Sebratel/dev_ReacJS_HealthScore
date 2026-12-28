// 10/12/2026: contrato sem protocolo no escopo não pontua SLA nem Média de SLA.
// Caso real: a única visita foi improdutiva num protocolo cancelado (M10); a
// improdutiva conta (M6), mas antes era anulada por +5 (nenhum atraso) e +5
// (média até 1 dia) de um contrato que não tinha protocolo.
import { describe, it, expect } from 'vitest'
import { DEFAULT_FIELD_CONFIG } from '../src/features/field-engine/fieldConfig.ts'
import { buildFieldEngineData } from '../src/features/field-engine/fieldEngine.ts'

const base = {
  clientId: 'x', name: 'X', contractNumber: '1', city: 'C', plan: 'P', monthlyValue: 100,
  contractDate: '2024-01-01', protocolExposureMonths: 10.1,
  protocolCount: 0, scheduleCount: 0, slaLateCount: 0, avgSlaDays: 0, reasons: [], technicians: [],
  improdCodes: {},
}
const s = (x) => buildFieldEngineData([x], DEFAULT_FIELD_CONFIG).scores[0]
const pts = (r, k) => r.indicators.find((i) => i.key === k).points

describe('contrato sem protocolo no escopo', () => {
  it('sem protocolo e sem improdutiva: nota 100, SLA e média sem pontos', () => {
    const r = s(base)
    expect(r.healthScore).toBe(100)
    expect(pts(r, 'slaOverdue')).toBe(0)
    expect(pts(r, 'avgSla')).toBe(0)
    expect(r.indicators.find((i) => i.key === 'avgSla').value).toContain('sem protocolo')
  })
  it('só improdutiva da empresa em protocolo cancelado: 100 − 5 = 95', () => {
    const r = s({ ...base, improdCodes: { 'MAN.001': 1 } })
    expect(pts(r, 'improdutive')).toBe(-5)
    expect(pts(r, 'slaOverdue')).toBe(0)
    expect(pts(r, 'avgSla')).toBe(0)
    expect(r.healthScore).toBe(95)
  })
  it('com protocolo, SLA e média continuam pontuando', () => {
    const r = s({ ...base, protocolCount: 1, avgSlaDays: 0.5, improdCodes: { 'MAN.001': 1 } })
    expect(pts(r, 'slaOverdue')).toBe(0) // nenhum atraso = 0 (PMO, 26/12/2026)
    expect(r.indicators.find((i) => i.key === 'avgSla').value).toBe('12 h') // 0,5 dia = 12 h, lido (0 ponto desde 27/12/2026)
  })
})
