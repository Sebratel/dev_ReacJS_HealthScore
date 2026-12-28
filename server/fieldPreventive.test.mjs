// Preventivo executado (PMO, 26/12/2026): +10 por mês com preventivo, no máximo
// 1 por mês; não é reparo (não entra no M2 nem no SLA); o contrato só com
// preventivo entra no módulo.
import { describe, it, expect } from 'vitest'
import { buildFieldEngineData } from '../src/features/field-engine/fieldEngine.ts'
import { DEFAULT_FIELD_CONFIG } from '../src/features/field-engine/fieldConfig.ts'
import { QUERIES, FIELD_PREVENT_CODES } from '../scripts/queries/registry.mjs'

const base = {
  clientId: '1', name: 'X', contractNumber: '1', contractDate: '2020-01-01', city: 'C', plan: 'P', monthlyValue: 100,
  protocolCount: 0, scheduleCount: 0, slaLateCount: 0, avgSlaDays: null, reasons: [], technicians: [], improdCodes: {},
  protocolExposureMonths: 12,
}
const score = (c) => buildFieldEngineData([c], DEFAULT_FIELD_CONFIG).scores[0]
const sqlOf = (id) => QUERIES.find((q) => q.id === id).sql.replace(/\s+/g, ' ')

describe('Preventivos (Manutenção)', () => {
  it('+10 por mês com preventivo, somando os meses', () => {
    const s = score({ ...base, protocolCount: 2, avgSlaDays: 0.5, preventiveMonths: 2 })
    expect(s.indicators.find((i) => i.key === 'preventive').points).toBe(20)
    expect(s.indicators.find((i) => i.key === 'preventive').value).toBe('2 meses com preventivo executado')
  })
  it('compensa o desconto dos reparos, com teto de 100', () => {
    const sem = score({ ...base, protocolCount: 3, avgSlaDays: 0.5 }).healthScore
    const com = score({ ...base, protocolCount: 3, avgSlaDays: 0.5, preventiveMonths: 1 }).healthScore
    expect(com).toBe(Math.min(100, sem + 10))
    expect(score({ ...base, preventiveMonths: 3 }).healthScore).toBe(100)
  })
  it('sem preventivo não pontua', () => {
    expect(score({ ...base, protocolCount: 1, avgSlaDays: 0.5 }).indicators.find((i) => i.key === 'preventive').points).toBe(0)
  })
  it('tipos de prevenção não entram como reparo', () => {
    expect(FIELD_PREVENT_CODES).toEqual(['MNT.CLN.TEC.136', 'MNT.CLN.TEC.138', 'MNT.CLN.TEC.147'])
    expect(sqlOf('Q_FIELD_PROT')).not.toContain("'MNT.CLN.TEC.136'")
  })
  for (const id of ['Q_FIELD_PREVENT', 'Q_COH_FIELD_PREVENT']) {
    it(`${id}: executado no campo, concluído, não cancelado, mês da conclusão`, () => {
      const sql = sqlOf(id)
      expect(sql).toContain("count(distinct date_trunc('month', a.conclusion_date)) meses")
      expect(sql).toContain('exists (select 1 from service_desk_slots sx where sx.pre_reserved_assignment_id = a.id)')
      expect(sql).toContain('a.conclusion_date is not null')
      expect(sql).toContain('ai.incident_status_id is distinct from 8')
      for (const c of FIELD_PREVENT_CODES) expect(sql).toContain(`'${c}'`)
    })
  }
})

// P15 (PMO, 26/12/2026): reparo corporativo do time interno, sem campo, vai para o Suporte.
import { SUP_CORP_CODES } from '../scripts/queries/registry.mjs'
describe('Suporte — corporativo do time interno (P15)', () => {
  it('tipos corporativos de manutenção, fora das equipes de campo', () => {
    expect(SUP_CORP_CODES).toEqual(['MNT.CLN.TEC.119', 'MNT.CLN.TEC.145', 'MNT.CLN.TEC.146', 'MNT.CLN.TEC.167'])
    for (const id of ['Q_SUP_PROT', 'Q_COH_SUP']) {
      const sql = sqlOf(id)
      expect(sql).toContain("btrim(it.code) = any(array['MNT.CLN.TEC.119', 'MNT.CLN.TEC.145', 'MNT.CLN.TEC.146', 'MNT.CLN.TEC.167'])")
      expect(sql).toContain("btrim(tm.title) <> all(array['Equipe Field Service'")
      expect(sql).toContain('not exists (select 1 from service_desk_slots s where s.pre_reserved_assignment_id = a.id)')
    }
  })
})
