// Instalação: contrato só com improdutiva entra no módulo (decisão de 27/12/2026),
// como na Manutenção. Caso: a única instalação foi cancelada depois de uma visita
// improdutiva — o protocolo cancelado não conta, mas a improdutiva sim (P13).
import { describe, it, expect } from 'vitest'
import { DEFAULT_INSTALLATION_CONFIG } from '../src/features/installation-engine/installationConfig.ts'
import { buildInstallationEngineData } from '../src/features/installation-engine/installationEngine.ts'
import { readFileSync } from 'node:fs'

const base = {
  clientId: 'n', name: 'N', contractNumber: '9', city: 'C', plan: 'P', monthlyValue: 100, contractDate: '2026-05-13',
  installProtocols: 0, installScheduleCount: 0, installSlaLateCount: 0, installTechnicians: [],
}

describe('Instalação: contrato só com improdutiva', () => {
  it('a base do módulo aceita protocolo OU improdutiva', () => {
    const src = readFileSync(new URL('./engines.mjs', import.meta.url), 'utf8').replace(/\s+/g, ' ')
    expect(src).toContain("installation: { base: (c) => c.installProtocols > 0 || Object.keys(c.installImprodCodes || {}).length > 0")
  })
  it('sem protocolo: a improdutiva pontua e o SLA fica sem leitura', () => {
    const d = buildInstallationEngineData([{ ...base, installImprodCodes: { 'INST.006': 1 } }], DEFAULT_INSTALLATION_CONFIG)
    const s = d.scores[0]
    const sla = s.indicators.find((i) => i.key === 'slaOverdue')
    expect(sla.points).toBe(0)
    expect(sla.value).toBe('— (sem protocolo no período)')
    const imp = s.indicators.find((i) => i.key === 'improdutive')
    expect(imp.points).toBeLessThan(0)
    expect(s.healthScore).toBe(100 + imp.points)
  })
  it('com protocolo, o SLA segue pontuando como antes', () => {
    const d = buildInstallationEngineData([{ ...base, installProtocols: 1, installSlaLateCount: 1 }], DEFAULT_INSTALLATION_CONFIG)
    expect(d.scores[0].indicators.find((i) => i.key === 'slaOverdue').points).toBe(-10)
  })
})
