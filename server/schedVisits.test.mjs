// Item M6 (parte 1, decidido em 03/11/2026): "Agendamentos" conta visitas,
// não horários de 30 minutos da agenda. Horários seguidos ou simultâneos do
// mesmo protocolo são 1 visita.
import { describe, it, expect } from 'vitest'
import { getDefaultSql } from '../scripts/queries/registry.mjs'

const SCHED = ['Q_FIELD_SCHED', 'Q_INST_SCHED', 'Q_COH_FIELD_SCHED', 'Q_COH_INST_SCHED']
const norm = (s) => s.replace(/\s+/g, ' ')

describe('Agendamentos = visitas', () => {
  for (const id of SCHED) {
    it(`${id} agrupa horários seguidos do mesmo protocolo`, () => {
      const sql = norm(getDefaultSql(id))
      expect(sql).not.toContain('count(distinct sds.id)')
      expect(sql).toContain('partition by aid')
      expect(sql).toContain('prev_end < begin_date')
      expect(sql).toContain('pre_reserved_assignment_id = a.id')
      expect(sql).toMatch(/schedule_count/)
      expect(sql).toMatch(/technicians/)
    })
  }
  it('Manutenção mantém o escopo do M1', () => {
    for (const id of ['Q_FIELD_SCHED', 'Q_COH_FIELD_SCHED']) {
      const sql = norm(getDefaultSql(id))
      expect(sql).toContain('left join teams tm on tm.id = a.team_id')
      expect(sql).toContain('MNT.CLN.TEC.052')
    }
  })
  it('Instalação mantém o filtro ATV', () => {
    for (const id of ['Q_INST_SCHED', 'Q_COH_INST_SCHED']) {
      expect(norm(getDefaultSql(id))).toContain("it.code like 'ATV%'")
    }
  })
})
