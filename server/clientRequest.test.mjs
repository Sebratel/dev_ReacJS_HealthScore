// M7 (05/11/2026): agendamento a pedido do cliente na Manutenção.
import { describe, it, expect } from 'vitest'
import { getDefaultSql, IMPROD_EMPRESA_CODES, IMPROD_CLIENTE_CODES, CHECKLIST_ONLY_FROM } from '../scripts/queries/registry.mjs'
import { IMPROD_CODES } from '../src/utils/improdutive.ts'
import { DEFAULT_FIELD_CONFIG } from '../src/features/field-engine/fieldConfig.ts'
import { buildFieldEngineData } from '../src/features/field-engine/fieldEngine.ts'
import { scoreClientRequest, CLIENT_REQ_INDICES } from '../src/features/field-engine/clientRequest.ts'

const norm = (s) => s.replace(/\s+/g, ' ')

describe('regra e SQL', () => {
  it('códigos de improdutiva da query = tabela de pesos', () => {
    expect([...IMPROD_EMPRESA_CODES].sort()).toEqual(IMPROD_CODES.filter((c) => c.causa === 'empresa').map((c) => c.code).sort())
    expect([...IMPROD_CLIENTE_CODES].sort()).toEqual(IMPROD_CODES.filter((c) => c.causa === 'cliente').map((c) => c.code).sort())
  })
  it('a partir de 01/11/2026 só o checklist', () => expect(CHECKLIST_ONLY_FROM).toBe('2026-11-01'))
  for (const id of ['Q_FIELD_CLIENT_REQ', 'Q_COH_FIELD_CLIENT_REQ']) {
    it(`${id}: checklist, máscara, agenda, improdutivas e escopo do M1`, () => {
      const sql = norm(getDefaultSql(id))
      expect(sql).toContain('ai.beginning_checklist ck')
      expect(sql).toContain('cross join lateral')
      expect(sql).toContain("ilike '%Motivo da Data:%'")
      expect(sql).toContain("p.criado < '2026-11-01'")
      expect(sql).toContain("p.criado >= '2026-11-01' then false")
      expect(sql).toContain('pre_reserved_assignment_id')
      expect(sql).toContain("'\\([^)]*x[^)]*\\)'")
      expect(sql).toContain("E'\\n'")
      expect(sql).toContain('left join teams tm on tm.id = a.team_id')
      expect(sql).toContain('ai.incident_status_id is distinct from 8')
      expect(sql).toMatch(/pedido_ok.*pedido_falha.*pedido_neutro.*atrasos_perdoados.*avg_sla_restante/)
    })
  }
})

describe('pontos', () => {
  const t = (info) => scoreClientRequest(info, CLIENT_REQ_INDICES).total
  const base = { ok: 0, falha: 0, neutro: 0, atrasosPerdoados: 0, avgSlaRestante: 1 }
  it('+3 por atendido, limite +5; −3 por falha, limite −9', () => {
    expect(t({ ...base, ok: 1 })).toBe(3)
    expect(t({ ...base, ok: 3 })).toBe(5)
    expect(t({ ...base, falha: 1 })).toBe(-3)
    expect(t({ ...base, falha: 4 })).toBe(-9)
    expect(t({ ...base, ok: 1, falha: 1 })).toBe(0)
    expect(t({ ...base, neutro: 2 })).toBe(0)
  })
})

describe('engine', () => {
  const c = {
    clientId: 'x', name: 'X', contractNumber: '1', city: 'C', plan: 'P', monthlyValue: 100,
    contractDate: '2024-01-01', protocolExposureMonths: 10.1,
    protocolCount: 3, scheduleCount: 3, slaLateCount: 2, avgSlaDays: 2.5, reasons: [], technicians: [],
  }
  const s = (x) => buildFieldEngineData([x], DEFAULT_FIELD_CONFIG).scores[0]
  it('sem M7 nada muda: 100 − 5 − 20 + 0 = 75', () => expect(s(c).healthScore).toBe(75))
  it('1 atraso a pedido atendido no dia: atraso cai para 1, média sem ele, +3', () => {
    const r = s({ ...c, clientReq: { ok: 1, falha: 0, neutro: 0, atrasosPerdoados: 1, avgSlaRestante: 0.8 } })
    // 100 − 5 (protocolos) − 10 (1 atraso) + 5 (média ≤ 1 d) + 3 (pedido atendido)
    expect(r.healthScore).toBe(93)
    expect(r.indicators.find((i) => i.key === 'slaOverdue').value).toBe('1 (+1 a pedido do cliente, não contam)')
  })
  it('só protocolos perdoados: Média de SLA fica sem nota', () => {
    const r = s({ ...c, slaLateCount: 1, clientReq: { ok: 0, falha: 0, neutro: 1, atrasosPerdoados: 1, avgSlaRestante: null } })
    expect(r.indicators.find((i) => i.key === 'avgSla').points).toBe(0)
    expect(r.indicators.find((i) => i.key === 'avgSla').value).toContain('só protocolos a pedido')
  })
  it('só protocolos em aberto (sem M7): Média de SLA sem leitura, não ganha +5', () => {
    const r = s({ ...c, slaLateCount: 0, avgSlaDays: null })
    expect(r.indicators.find((i) => i.key === 'avgSla').points).toBe(0)
    expect(r.indicators.find((i) => i.key === 'avgSla').value).toBe('— (só protocolos em aberto)')
    // 100 − 5 (protocolos) + 5 (nenhum atraso), sem a Média de SLA
    expect(r.healthScore).toBe(100)
  })
  it('média ≤ 1 dia continua ganhando +5', () => {
    const r = s({ ...c, slaLateCount: 0, avgSlaDays: 0.5 })
    expect(r.indicators.find((i) => i.key === 'avgSla').points).toBe(5)
  })
  it('falha conta o atraso normal e −3', () => {
    const r = s({ ...c, clientReq: { ok: 0, falha: 1, neutro: 0, atrasosPerdoados: 0, avgSlaRestante: 2.5 } })
    expect(r.healthScore).toBe(72)
  })
})
