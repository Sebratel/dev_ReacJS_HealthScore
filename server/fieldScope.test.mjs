// Escopo da Manutenção (item M1): todas as queries do contador de campo — da
// base ativa e da coorte de cancelados — precisam aplicar a MESMA regra. Se uma
// delas voltar ao filtro antigo ("todo tipo ativo"), ativos e cancelados passam
// a ser medidos com réguas diferentes e a pontuação sugerida (lift) fica torta.
import { describe, it, expect } from 'vitest'
import { QUERIES, FIELD_MAINT_CODES, FIELD_TEAMS } from '../scripts/queries/registry.mjs'

const FIELD_IDS = [
  'Q_FIELD_PROT', 'Q_FIELD_SCHED', 'Q_FIELD_REASONS', 'Q_FIELD_REASON_LIST', 'Q_FIELD_TECH_LIST',
  'Q_COH_FIELD_PROT', 'Q_COH_FIELD_SCHED', 'Q_COH_FIELD_REASONS',
]
const sqlOf = (id) => {
  const q = QUERIES.find((x) => x.id === id)
  if (!q) throw new Error(`query ${id} não encontrada`)
  return q.sql
}

describe('escopo da Manutenção (M1)', () => {
  it('lista os 8 tipos de reparo (7 validados + o corporativo 146, 10/12/2026) e nenhum de prevenção', () => {
    expect(FIELD_MAINT_CODES).toHaveLength(8)
    expect(FIELD_MAINT_CODES).toContain('MNT.CLN.TEC.146')
    expect(FIELD_MAINT_CODES).not.toContain('MNT.CLN.TEC.147')
    expect(FIELD_MAINT_CODES).not.toContain('MNT.CLN.TEC.136')
    expect(FIELD_MAINT_CODES).not.toContain('MNT.CLN.TEC.138')
  })

  it('não conta a equipe de suporte remoto', () => {
    expect(FIELD_TEAMS).toContain('Equipe Field Service')
    expect(FIELD_TEAMS).not.toContain('Suporte - Atendimento')
  })

  it('não conta as equipes do segmento de rádio vendido (01/12/2026)', () => {
    expect(FIELD_TEAMS).not.toContain('Técnica [Nova Santa Rita]')
    expect(FIELD_TEAMS).not.toContain('Técnica [Triunfo]')
  })

  for (const id of FIELD_IDS) {
    it(`${id} aplica tipo, equipe e exclusão de suporte remoto`, () => {
      const sql = sqlOf(id)
      expect(sql).toContain('left join teams tm on tm.id = a.team_id')
      for (const code of FIELD_MAINT_CODES) expect(sql).toContain(`'${code}'`)
      expect(sql).toContain("'Equipe Field Service'")
      expect(sql).toMatch(/ilike 'Suporte T_cnico%'/)
      // 22/12/2026: Suporte Técnico fora em qualquer equipe (sem exceção da Field Service)
      expect(sql).not.toContain("btrim(tm.title) <> 'Equipe Field Service'")
      expect(sql).not.toMatch(/it\.active is true or cs\.title in/)
    })
  }

  for (const id of ['Q_FIELD_IMPROD', 'Q_COH_FIELD_IMPROD', ...FIELD_IDS]) {
    it(`${id}: Suporte Técnico fora em qualquer equipe; Operações Corporativas só com agenda de campo (22/12/2026)`, () => {
      const sql = sqlOf(id).replace(/\s+/g, ' ')
      expect(sql).toContain("and coalesce(cs.title, '') not ilike 'Suporte T_cnico%'")
      expect(sql).toContain("(coalesce(cs.title, '') not ilike 'Opera__es Corporativas%' or exists (select 1 from service_desk_slots sx where sx.pre_reserved_assignment_id = a.id))")
    })
  }

  it('Instalação continua com o próprio filtro (ATV%), sem a regra de equipe', () => {
    const sql = sqlOf('Q_INST_PROT')
    expect(sql).toMatch(/it\.code like 'ATV%'/)
    expect(sql).not.toContain('left join teams tm')
  })
})

// 23/12/2026: na Instalação a telefonia passou a contar; tipo
// corporativo só quando agendado no campo ou, desde 27/12/2026 (P22), com
// patrimônio alocado. A retirada corporativa (181) fica fora.
import { INST_PHONE_CODES, INST_EXCLUDED_CODES } from '../scripts/queries/registry.mjs'
describe('escopo da Instalação (10/12/2026)', () => {
  it('telefonia: os três tipos ATV', () => {
    expect(INST_PHONE_CODES).toEqual(['ATV.CLN.TEC.011', 'ATV.CLN.TEC.013', 'ATV.CLN.TEC.024'])
  })
  for (const id of ['Q_INST_PROT', 'Q_INST_SCHED', 'Q_INST_IMPROD', 'Q_INST_JOURNEY', 'Q_COH_INST_PROT', 'Q_COH_INST_SCHED', 'Q_COH_INST_IMPROD', 'Q_COH_INST_JOURNEY']) {
    it(`${id} conta telefonia e exige agenda de campo para o tipo corporativo`, () => {
      const sql = sqlOf(id).replace(/\s+/g, ' ')
      expect(sql).toContain("btrim(it.code) = any(array['ATV.CLN.TEC.011', 'ATV.CLN.TEC.013', 'ATV.CLN.TEC.024'])")
      expect(sql).toContain("not (it.code ilike '%CORP%' or it.title ilike '%CORP%' or it.code like 'ATV.EMP%')")
      expect(sql).toContain('exists (select 1 from service_desk_slots sx where sx.pre_reserved_assignment_id = a.id)')
      expect(sql).toContain('or exists (select 1 from patrimony_packing_lists ppx join patrimony_packing_list_items plx on plx.patrimony_packing_list_id = ppx.id where ppx.assignment_id = a.id)')
      expect(sql).toContain("btrim(it.code) <> all(array['ATV.CLN.TEC.181'])")
    })
  }
  it('retirada corporativa (181) fora da Instalação', () => {
    expect(INST_EXCLUDED_CODES).toEqual(['ATV.CLN.TEC.181'])
  })
})

// Item M10: protocolo cancelado (incident_status_id = 8) fica fora da Manutenção.
import { INCIDENT_STATUS_CANCELLED } from '../scripts/queries/registry.mjs'
describe('M10 — protocolo cancelado fora', () => {
  it('status cancelado é 8', () => expect(INCIDENT_STATUS_CANCELLED).toBe(8))
  for (const id of ['Q_FIELD_PROT', 'Q_FIELD_SCHED', 'Q_FIELD_REASONS', 'Q_FIELD_REASON_LIST', 'Q_FIELD_TECH_LIST', 'Q_COH_FIELD_PROT', 'Q_COH_FIELD_SCHED', 'Q_COH_FIELD_REASONS']) {
    it(`${id} exclui cancelado`, () => {
      expect(sqlOf(id).replace(/\s+/g, ' ')).toContain('ai.incident_status_id is distinct from 8')
    })
  }
  for (const id of ['Q_INST_PROT', 'Q_INST_SCHED', 'Q_INST_TECH_LIST', 'Q_COH_INST_PROT', 'Q_COH_INST_SCHED']) {
    it(`${id} (Instalação) também exclui cancelado`, () => {
      expect(sqlOf(id).replace(/\s+/g, ' ')).toContain('ai.incident_status_id is distinct from 8')
    })
  }
})
