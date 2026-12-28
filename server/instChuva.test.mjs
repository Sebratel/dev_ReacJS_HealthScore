// Chuva na Instalação (PMO, 27/12/2026): "se chover, pontuar apenas pelo tempo
// de instalação". A improdutiva por chuva vale 0 (e não entra no "2 ou mais")
// e o protocolo com improdutiva por chuva não conta como SLA atrasado.
// Na Manutenção nada muda.
import { describe, it, expect } from 'vitest'
import { getDefaultSql, INST_RAIN_CODES as SQL_RAIN } from '../scripts/queries/registry.mjs'
import { DEFAULT_INSTALLATION_CONFIG, INST_RAIN_CODES } from '../src/features/installation-engine/installationConfig.ts'
import { buildInstallationEngineData } from '../src/features/installation-engine/installationEngine.ts'
import { DEFAULT_FIELD_CONFIG } from '../src/features/field-engine/fieldConfig.ts'

const norm = (s) => s.replace(/\s+/g, ' ')

describe('chuva na Instalação', () => {
  it('mesma lista de códigos no front e nas consultas', () => {
    expect(INST_RAIN_CODES).toEqual(['INST.004', 'INST.005', 'MAN.004', 'MAN.005'])
    expect(SQL_RAIN).toEqual(INST_RAIN_CODES)
  })
  it('códigos de chuva valem 0 na Instalação e seguem −5 na Manutenção', () => {
    const inst = DEFAULT_INSTALLATION_CONFIG.indicators.improdutive.indices
    const field = DEFAULT_FIELD_CONFIG.indicators.improdutive.indices
    for (const c of INST_RAIN_CODES) {
      expect(inst.find((i) => i.key === c).points).toBe(0)
      expect(field.find((i) => i.key === c).points).toBe(-5)
    }
    expect(inst.find((i) => i.key === 'INST.017').points).toBe(-5)
  })
  it('códigos de chuva travados na Instalação (com motivo); na Manutenção, editáveis', () => {
    const inst = DEFAULT_INSTALLATION_CONFIG.indicators.improdutive.indices
    const field = DEFAULT_FIELD_CONFIG.indicators.improdutive.indices
    for (const c of INST_RAIN_CODES) {
      expect(inst.find((i) => i.key === c).locked).toMatch(/regra da PMO/)
      expect(field.find((i) => i.key === c).locked).toBeUndefined()
    }
    expect(inst.find((i) => i.key === 'INST.017').locked).toBeUndefined()
  })
  for (const id of ['Q_INST_PROT', 'Q_COH_INST_PROT']) {
    it(`${id}: protocolo com chuva não conta como atrasado`, () => {
      const sql = norm(getDefaultSql(id))
      expect(sql).toContain('count(*) filter (where late and not chuva) sla_late_count')
      expect(sql).toContain("rc.description ~ '(INST|MAN)\\.00[45]')")
    })
  }
  it('Q_FIELD_PROT (Manutenção) não muda', () => {
    expect(norm(getDefaultSql('Q_FIELD_PROT'))).not.toContain('not chuva')
  })
  it('engine: chuva sozinha = 0; chuva + 1 do cliente = −1 (não vira 2 ou mais)', () => {
    const base = {
      clientId: 'i', name: 'I', contractNumber: '1', city: 'C', plan: 'P', monthlyValue: 100, contractDate: '2026-05-13',
      installProtocols: 1, installScheduleCount: 1, installSlaLateCount: 1, installTechnicians: [],
    }
    const score = (codes) => buildInstallationEngineData([{ ...base, installImprodCodes: codes }], DEFAULT_INSTALLATION_CONFIG).scores[0].healthScore
    const s0 = score(undefined)
    expect(score({ 'INST.004': 3 })).toBe(s0)
    expect(score({ 'INST.005': 1, 'INST.006': 1 })).toBe(s0 - 1)
    expect(score({ 'INST.017': 1, 'INST.006': 1 })).toBe(s0 - 5)
  })
})

// 2.015 (PMO P14, 27/12/2026): só informativo — 0 ponto e travado na Instalação.
describe('2.015 na Instalação', () => {
  it('vale 0 e está travado, com o motivo da P14', () => {
    const i = DEFAULT_INSTALLATION_CONFIG.indicators.improdutive.indices.find((x) => x.key === '2.015')
    expect(i.points).toBe(0)
    expect(i.locked).toMatch(/P14/)
  })
  it('engine: 2.015 não pontua nem entra no "2 ou mais"', () => {
    const base = {
      clientId: 'j', name: 'J', contractNumber: '2', city: 'C', plan: 'P', monthlyValue: 100, contractDate: '2026-05-13',
      installProtocols: 1, installScheduleCount: 1, installSlaLateCount: 0, installTechnicians: [],
    }
    const score = (codes) => buildInstallationEngineData([{ ...base, installImprodCodes: codes }], DEFAULT_INSTALLATION_CONFIG).scores[0].healthScore
    const s0 = score(undefined)
    expect(score({ '2.015': 2 })).toBe(s0)
    expect(score({ '2.015': 1, 'INST.006': 1 })).toBe(s0 - 1)
  })
})
