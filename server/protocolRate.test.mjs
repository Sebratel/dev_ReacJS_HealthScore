// Item M2 (03/11/2026): Manutenção pontua protocolos por mês de exposição.
import { describe, it, expect } from 'vitest'
import { exposureMonths, protocolsPerMonth, clientProtocolRate, windowStartFor, activeWindowStartFor, activeRefDate, MIN_EXPOSURE_MONTHS, WINDOW_FLOOR as WINDOW_FLOOR_TS } from '../src/features/field-engine/exposure.ts'
import { PROTOCOL_RANGES, bucketByMax, DEFAULT_FIELD_CONFIG } from '../src/features/field-engine/fieldConfig.ts'
import { buildFieldEngineData } from '../src/features/field-engine/fieldEngine.ts'
import { ACTIVE_WIN_START, WINDOW_FLOOR, winStart } from '../scripts/queries/registry.mjs'

const band = (count, months) => bucketByMax(protocolsPerMonth(count, months), PROTOCOL_RANGES).key

describe('exposição', () => {
  it('RG-01: 12 meses fechados + o mês em andamento; o mês antigo sai quando o corrente fecha', () => {
    expect(windowStartFor('2027-01-01')).toBe('2026-01-01')
    expect(windowStartFor('2027-01-15')).toBe('2026-01-01')
    expect(windowStartFor('2027-01-30')).toBe('2026-01-01')
    expect(windowStartFor('2027-01-31')).toBe('2026-02-01')
    expect(windowStartFor('2026-12-31')).toBe('2026-01-01')
    expect(windowStartFor('2027-02-28')).toBe('2026-03-01')
    expect(windowStartFor('2028-02-28')).toBe('2027-02-01') // bissexto: fevereiro só fecha no dia 29
    expect(windowStartFor('2027-03-20')).toBe('2026-03-01')
    expect(windowStartFor(new Date('2027-06-10T12:00:00Z'))).toBe('2026-06-01')
  })
  it('RG-01: nos ativos a janela não começa antes de 01/01/2026 (cargas de dezembro/2026)', () => {
    expect(windowStartFor('2026-12-15')).toBe('2025-12-01')
    expect(activeWindowStartFor('2026-12-15')).toBe('2026-01-01')
    expect(activeWindowStartFor('2027-01-15')).toBe('2026-01-01')
    expect(activeWindowStartFor('2027-01-31')).toBe('2026-02-01')
  })
  it('RG-08: referência dos ativos = dia anterior (fuso de Brasília)', () => {
    expect(activeRefDate(new Date('2027-01-01T03:05:00Z'))).toBe('2026-12-31') // 00h05 em Brasília
    expect(activeWindowStartFor(activeRefDate(new Date('2027-01-01T03:05:00Z')))).toBe('2026-01-01')
    expect(activeWindowStartFor(activeRefDate(new Date('2027-02-01T03:05:00Z')))).toBe('2026-02-01')
  })
  it('RG-01: o SQL usa a mesma regra', () => {
    expect(winStart('x')).toBe("(date_trunc('month', x::date + 1) - interval '12 months')")
    expect(ACTIVE_WIN_START).toBe("greatest((date_trunc('month', (current_date - 1)::date + 1) - interval '12 months'), date '2026-01-01')")
    expect(WINDOW_FLOOR).toBe(WINDOW_FLOOR_TS)
  })
  it('contrato anterior à janela conta desde o início da janela', () => {
    expect(exposureMonths('2023-05-10', '2026-01-01', '2026-11-03')).toBeCloseTo(10.1, 1)
  })
  it('contrato novo conta desde a data do contrato', () => {
    expect(exposureMonths('2026-09-03', '2026-01-01', '2026-11-03')).toBeCloseTo(2.0, 1)
  })
  it('contrato sem data conta a janela toda; fim antes do início dá 0', () => {
    expect(exposureMonths(null, '2026-01-01', '2026-11-03')).toBeCloseTo(10.1, 1)
    expect(exposureMonths('2026-12-01', '2026-01-01', '2026-11-03')).toBe(0)
  })
  it('piso de 1 mês', () => {
    expect(MIN_EXPOSURE_MONTHS).toBe(1)
    expect(protocolsPerMonth(1, 0.3)).toBe(1)
    expect(protocolsPerMonth(0, 0.3)).toBe(0)
  })
})

describe('faixas por mês', () => {
  it('contrato com a janela inteira (~10,1 meses) fica na mesma faixa da contagem antiga', () => {
    const antiga = (n) => (n <= 1 ? '1' : n <= 3 ? '2-3' : n <= 6 ? '4-6' : n <= 10 ? '7-10' : '11+')
    for (let n = 1; n <= 14; n++) expect(band(n, 10.1)).toBe(antiga(n))
  })
  it('exemplo da área: 2 protocolos em 2 meses pesa mais que 2 em 10', () => {
    expect(band(2, 2)).toBe('7-10')
    expect(band(2, 10.1)).toBe('2-3')
  })
  it('1 protocolo no primeiro mês cai em 7 a 10 (piso de 1 mês)', () => {
    expect(band(1, 0.4)).toBe('7-10')
  })
})

describe('engine', () => {
  const base = {
    clientId: 'x', name: 'X', contractNumber: '1', city: 'C', plan: 'P', monthlyValue: 100,
    protocolCount: 2, scheduleCount: 0, slaLateCount: 0, avgSlaDays: 0, reasons: [], technicians: [],
  }
  it('usa a exposição da carga quando existe', () => {
    expect(clientProtocolRate({ ...base, contractDate: '2020-01-01', protocolExposureMonths: 2 })).toBe(1)
  })
  it('pontua pela taxa e mostra a conta na tela', () => {
    const data = buildFieldEngineData(
      [{ ...base, contractDate: '2026-09-03', protocolExposureMonths: 2 }, { ...base, clientId: 'y', contractNumber: '2', contractDate: '2020-01-01', protocolExposureMonths: 10.1 }],
      DEFAULT_FIELD_CONFIG,
    )
    const novo = data.scores.find((s) => s.contractNumber === '1')
    const antigo = data.scores.find((s) => s.contractNumber === '2')
    expect(novo.byKey?.protocolCount ?? novo.factors.find((f) => f.label.startsWith('Protocolos')).points).toBe(-20)
    expect(antigo.factors.find((f) => f.label.startsWith('Protocolos')).points).toBe(-5)
    const ind = novo.indicators.find((i) => i.key === 'protocolCount')
    expect(ind.value).toBe('2 em 2,0 meses · 1,0/mês')
  })
})
