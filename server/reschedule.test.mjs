// Reagendamentos sem improdutiva (PMO, 26/12/2026): −1 por protocolo com mais
// reagendamentos ("Reagendado para …") do que improdutivas, na Manutenção e na Instalação.
import { describe, it, expect } from 'vitest'
import { buildFieldEngineData } from '../src/features/field-engine/fieldEngine.ts'
import { DEFAULT_FIELD_CONFIG } from '../src/features/field-engine/fieldConfig.ts'
import { buildInstallationEngineData } from '../src/features/installation-engine/installationEngine.ts'
import { DEFAULT_INSTALLATION_CONFIG } from '../src/features/installation-engine/installationConfig.ts'
import { QUERIES } from '../scripts/queries/registry.mjs'

const sqlOf = (id) => QUERIES.find((q) => q.id === id).sql.replace(/\s+/g, ' ')
const field = {
  clientId: '1', name: 'X', contractNumber: '1', contractDate: '2020-01-01', city: 'C', plan: 'P', monthlyValue: 100,
  protocolCount: 4, scheduleCount: 4, slaLateCount: 0, avgSlaDays: 2, reasons: [], technicians: [], improdCodes: {},
  protocolExposureMonths: 12,
}
const inst = {
  clientId: 'i', name: 'I', contractNumber: '2', city: 'C', plan: 'P', monthlyValue: 100, contractDate: '2026-05-13',
  installProtocols: 1, installScheduleCount: 1, installSlaLateCount: 2, installAvgSlaDays: 2, installSaleToScheduleDays: 3, installTechnicians: [],
}
const pts = (s) => s.indicators.find((i) => i.key === 'reschedule').points

describe('Reagendamentos sem improdutiva', () => {
  it('Manutenção: −1 por protocolo, somado', () => {
    const s0 = buildFieldEngineData([field], DEFAULT_FIELD_CONFIG).scores[0]
    const s2 = buildFieldEngineData([{ ...field, reagProtocols: 2 }], DEFAULT_FIELD_CONFIG).scores[0]
    expect(pts(s0)).toBe(0)
    expect(pts(s2)).toBe(-2)
    expect(s2.healthScore).toBe(s0.healthScore - 2)
  })
  it('Instalação: −1 por protocolo', () => {
    const s0 = buildInstallationEngineData([inst], DEFAULT_INSTALLATION_CONFIG).scores[0]
    const s1 = buildInstallationEngineData([{ ...inst, installReagProtocols: 1 }], DEFAULT_INSTALLATION_CONFIG).scores[0]
    expect(pts(s1)).toBe(-1)
    expect(s1.healthScore).toBe(s0.healthScore - 1)
  })
  for (const id of ['Q_FIELD_REAG', 'Q_INST_REAG', 'Q_COH_FIELD_REAG', 'Q_COH_INST_REAG']) {
    it(`${id}: relato "Reagendado para", sem duplicata no minuto, × improdutivas`, () => {
      const sql = sqlOf(id)
      expect(sql).toContain("r.description ~ '^\\s*Reagendado para [0-9]{2}/[0-9]{2}/[0-9]{4}'")
      expect(sql).toContain("date_trunc('minute', r.beginning_date)")
      expect(sql).toContain("filter (where rr.reag > rr.improd) protocolos")
      expect(sql).toContain('ai.incident_status_id is distinct from 8')
    })
  }
})
