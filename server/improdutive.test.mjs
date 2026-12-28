// Improdutivas (M6 e Instalação, 03/11/2026): causa da empresa (inclui chuva e
// risco) conta contra; ação do cliente atendida como pediu conta a favor.
// Agendamento fica informativo. PMO 27/12/2026: uma improdutiva = ponto do
// código (empresa −5, cliente −1); duas ou mais, de qualquer causa = −5.
// 01/12/2026 (decidido em 10/12/2026, P13): conta 1 por visita (protocolo ×
// dia) e código, inclusive em protocolo cancelado; 2.015 (improdutiva sem
// código de motivo) entra como causa 'processo', 0 ponto.
import { describe, it, expect } from 'vitest'
import { getDefaultSql } from '../scripts/queries/registry.mjs'
import { IMPROD_CODES, IMPROD_LIMITS, IMPROD_MULTI, improdIndices, scoreImprodutives } from '../src/utils/improdutive.ts'
import { DEFAULT_FIELD_CONFIG } from '../src/features/field-engine/fieldConfig.ts'
import { buildFieldEngineData } from '../src/features/field-engine/fieldEngine.ts'
import { DEFAULT_INSTALLATION_CONFIG } from '../src/features/installation-engine/installationConfig.ts'
import { buildInstallationEngineData } from '../src/features/installation-engine/installationEngine.ts'

const norm = (s) => s.replace(/\s+/g, ' ')
const causa = (code) => IMPROD_CODES.find((c) => c.code === code)?.causa

describe('tabela de códigos', () => {
  it('cobre MAN.001–013, INST.001–027, OPER.001–002, 2.015 e 2.016, sem repetir', () => {
    const codes = IMPROD_CODES.map((c) => c.code)
    expect(new Set(codes).size).toBe(codes.length)
    expect(codes.length).toBe(13 + 27 + 2 + 2)
  })
  it('códigos novos (10/12/2026): 023 e 2.016 empresa; 022, 024–027 cliente', () => {
    for (const c of ['INST.023', '2.016']) expect(causa(c)).toBe('empresa')
    for (const c of ['INST.022', 'INST.024', 'INST.025', 'INST.026', 'INST.027']) expect(causa(c)).toBe('cliente')
  })
  it('2.015 (sem código de motivo) é processo e começa com 0 ponto', () => {
    expect(causa('2.015')).toBe('processo')
    expect(improdIndices().find((i) => i.key === '2.015').points).toBe(0)
  })
  it('chuva, risco e endereço são empresa', () => {
    for (const c of ['MAN.004', 'MAN.005', 'INST.004', 'INST.005', 'INST.018', 'INST.019', 'MAN.010']) expect(causa(c)).toBe('empresa')
  })
  it('pedido, ausência, inviabilidade e cancelamento do cliente são cliente', () => {
    for (const c of ['MAN.002', 'MAN.003', 'MAN.008', 'MAN.009', 'MAN.011', 'INST.001', 'INST.002', 'INST.003', 'INST.006', 'INST.013', 'INST.016', 'INST.020', 'INST.021']) expect(causa(c)).toBe('cliente')
  })
  it('pontos iniciais (PMO, 26/12/2026): empresa −5, cliente −1; 2 ou mais = −5 (27/12/2026)', () => {
    const idx = improdIndices()
    expect(idx.find((i) => i.key === 'MAN.001').points).toBe(-5)
    expect(idx.find((i) => i.key === 'MAN.002').points).toBe(-1)
    expect(IMPROD_LIMITS).toEqual({ min: -5, max: 0 })
    expect(IMPROD_MULTI).toEqual({ minVisits: 2, points: -5 })
  })
})

describe('uma improdutiva = ponto do código; 2 ou mais = −5', () => {
  const idx = improdIndices()
  const total = (codes) => scoreImprodutives(codes, idx).total
  it('1 da empresa = −5; 4 de chuva = −5 (2 ou mais)', () => {
    expect(total({ 'MAN.001': 1 })).toBe(-5)
    expect(total({ 'MAN.004': 4 })).toBe(-5)
  })
  it('1 do cliente = −1; 2 do cliente = −5', () => {
    expect(total({ 'MAN.002': 1 })).toBe(-1)
    expect(total({ 'MAN.002': 1, 'MAN.008': 1 })).toBe(-5)
    expect(total({ 'MAN.002': 2 })).toBe(-5)
  })
  it('1 da empresa e 1 do cliente = −5', () => {
    expect(total({ 'MAN.006': 1, 'MAN.002': 1 })).toBe(-5)
  })
  it('fatores somam o total, incluindo o ajuste da regra', () => {
    for (const codes of [{ 'MAN.004': 4, 'MAN.002': 3 }, { 'MAN.002': 2 }]) {
      const r = scoreImprodutives(codes, idx)
      expect(r.factors.reduce((a, f) => a + f.points, 0)).toBe(r.total)
      expect(r.total).toBe(-5)
    }
  })
  it('código desconhecido é ignorado', () => expect(total({ 'MAN.999': 3 })).toBe(0))
  it('2.015 não pontua e não mexe no resto', () => {
    expect(total({ '2.015': 3 })).toBe(0)
    expect(total({ '2.015': 2, 'MAN.001': 1 })).toBe(-5)
    expect(total({ '2.015': 2, 'MAN.002': 1 })).toBe(-1)
  })
})

describe('queries', () => {
  for (const id of ['Q_FIELD_IMPROD', 'Q_COH_FIELD_IMPROD', 'Q_INST_IMPROD', 'Q_COH_INST_IMPROD']) {
    it(`${id} devolve contrato × código, 1 por visita, com cancelado`, () => {
      const sql = norm(getDefaultSql(id))
      expect(sql).toContain('join reports r on r.assignment_id = a.id')
      expect(sql).toContain("then substring(r.description from '((?:MAN|INST|OPER)\\.[0-9]{3})')")
      expect(sql).toContain("then '2.015' end) codigo")
      expect(sql).toContain("when r.description ~ '2\\.016\\s*-' then '2.016'")
      expect(sql).toContain('count(distinct (a.id, r.beginning_date::date)) n')
      expect(sql).toContain('group by 1, 2')
      expect(sql).not.toContain('ai.incident_status_id is distinct from 8')
    })
  }
  it('manutenção usa o escopo do M1; instalação usa ATV', () => {
    expect(norm(getDefaultSql('Q_FIELD_IMPROD'))).toContain('left join teams tm on tm.id = a.team_id')
    expect(norm(getDefaultSql('Q_INST_IMPROD'))).toContain("it.code like 'ATV%'")
  })
})

describe('engines', () => {
  const exemplo = {
    clientId: '100001', name: 'M', contractNumber: '100001', city: 'C', plan: 'P', monthlyValue: 100,
    contractDate: '2024-09-10', protocolExposureMonths: 10.1,
    protocolCount: 3, scheduleCount: 3, slaLateCount: 2, avgSlaDays: 1.4, reasons: [], technicians: [],
  }
  const field = (c) => buildFieldEngineData([c], DEFAULT_FIELD_CONFIG).scores[0]
  it('Manutenção: Agendamentos não pontua; exemplo sem improdutiva = 75', () => {
    const s = field({ ...exemplo, scheduleCount: 8 })
    expect(s.indicators.find((i) => i.key === 'scheduleCount').points).toBe(0)
    expect(field(exemplo).healthScore).toBe(75)
  })
  it('Manutenção: Daniela (4 chuva) = −5; cliente que reagendou leva −1', () => {
    expect(field({ ...exemplo, improdCodes: { 'MAN.004': 4 } }).healthScore).toBe(70)
    expect(field({ ...exemplo, improdCodes: { 'MAN.002': 1 } }).healthScore).toBe(74)
    expect(field({ ...exemplo, improdCodes: { 'MAN.004': 4 } }).indicators.find((i) => i.key === 'improdutive').value).toBe('MAN.004 ×4')
  })
  it('Instalação: Alterações de Agendamento não pontua; improdutiva pontua', () => {
    const base = {
      clientId: 'i', name: 'I', contractNumber: '1', city: 'C', plan: 'P', monthlyValue: 100, contractDate: '2026-05-13',
      installProtocols: 1, installScheduleCount: 1, installSlaLateCount: 1, installAvgSlaDays: 2, installSaleToScheduleDays: 3, installTechnicians: [],
    }
    const s0 = buildInstallationEngineData([base], DEFAULT_INSTALLATION_CONFIG).scores[0]
    expect(s0.indicators.find((i) => i.key === 'scheduleCount').points).toBe(0)
    const s1 = buildInstallationEngineData([{ ...base, installImprodCodes: { 'INST.017': 1 } }], DEFAULT_INSTALLATION_CONFIG).scores[0]
    expect(s1.healthScore).toBe(s0.healthScore - 5)
    const s2 = buildInstallationEngineData([{ ...base, installImprodCodes: { 'INST.006': 1 } }], DEFAULT_INSTALLATION_CONFIG).scores[0]
    expect(s2.healthScore).toBe(s0.healthScore - 1)
  })
})
