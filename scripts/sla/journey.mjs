// ─────────────────────────────────────────────────────────────────────────
// Jornada da instalação (itens M8 e M12, decididos em 06/11/2026).
//
// Por contrato vale SÓ a 1ª instalação (1º protocolo ATV não cancelado, pela
// abertura): as seguintes são ajuste, duplicidade, teste, troca de endereço.
// Três trechos, cada um com a sua régua:
//   Venda → cadastro   do envio no uMov (A1) ao cadastro do contrato, em horas
//                      úteis do BKO. Só venda externa com A1; interna, sem A1,
//                      outro canal ou contrato antigo ficam neutros (null).
//   Cadastro → agend.  do cadastro do contrato à AÇÃO de agendar (1º relato de
//                      agendamento, não o horário reservado), em horas úteis.
//                      Contrato antigo (protocolo aberto > 24 h depois do
//                      contrato: linha nova num contrato existente) começa na
//                      abertura do protocolo.
//   Instalação         da ação de agendar à 1ª alocação do patrimônio, em horas
//                      corridas (visão do cliente). O Financeiro não entra.
//                      Sem alocação de patrimônio fica neutro.
// Em aberto (sem agendamento ou sem alocação) não pontua.
// Antecipado (PMO, 27/12/2026): a 1ª alocação do patrimônio caiu num dia
// anterior ao do 1º agendamento, ou no mesmo dia num turno anterior (manhã
// antes da tarde). 1º agendamento = a 1ª reserva da agenda (data e turno);
// compara turno, não horário (a agenda reserva blocos de 30 min/1 h).
// ─────────────────────────────────────────────────────────────────────────
import { horasUteis, horasCorridas } from './horasUteis.mjs'

export const OLD_CONTRACT_HOURS = 24
/** Início da lista de vendas para o cruzamento: 35 dias antes da janela (ciclo vale 30). */
export function umovSalesSince(from) {
  const d = new Date(`${String(from instanceof Date ? from.toISOString() : from).slice(0, 10)}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 35)
  return d.toISOString().slice(0, 10)
}
const txt = (v) => (v === null || v === undefined ? '' : String(v).trim())
const arred = (v) => (v === null || v === undefined ? null : Math.round(v * 100) / 100)

/** Turno de um horário "YYYY-MM-DD HH:MI:SS": 1 manhã (< 12 h), 2 tarde (< 18 h), 3 noite. */
export function turnoOf(dt) {
  const h = Number(txt(dt).slice(11, 13))
  if (!Number.isFinite(h)) return null
  return h < 12 ? 1 : h < 18 ? 2 : 3
}
/**
 * Antecipado: alocação em dia anterior ao 1º agendamento, ou no mesmo dia em
 * turno anterior. `agenda1a` = "YYYY-MM-DD|turno" (Q_INST_JOURNEY).
 */
export function isEarly(alocacao, agenda1a) {
  const a = txt(alocacao); const g = txt(agenda1a)
  if (!a || !g) return false
  const [dia, turnoTxt] = g.split('|')
  const turno = Number(turnoTxt)
  const diaAloc = a.slice(0, 10)
  if (!dia || !diaAloc) return false
  if (diaAloc < dia) return true
  if (diaAloc > dia || !Number.isFinite(turno)) return false
  const t = turnoOf(a)
  return t !== null && t < turno
}

export function channelOf(canal) {
  const t = txt(canal).toLowerCase()
  if (t === 'vendedor externo') return 'externo'
  if (t === 'vendedor interno') return 'interno'
  return t || 'sem canal'
}

/**
 * Linhas da query (Q_INST_JOURNEY / Q_COH_INST_JOURNEY) → { contrato: jornada }.
 * `a1Da` vem de createUmovMatcher (null = sem dado do uMov). `sales` (Q_UMOV_SALES)
 * são TODAS as vendas do período, de qualquer status: passam pelo cruzador em
 * ordem de cadastro para a regra "um pedido gera uma venda" enxergar também a
 * venda cancelada antes de agendar, que não está entre os clientes ativos.
 */
export function computeJourneys(rows, a1Da = null, sales = []) {
  const out = new Map()
  const a1PorContrato = new Map()
  if (a1Da) {
    const todas = new Map()
    for (const r of [...sales, ...rows]) {
      const k = txt(r.contract_number)
      if (k && !todas.has(k)) todas.set(k, r)
    }
    const emOrdem = [...todas.values()].sort((a, b) => txt(a.contrato_criado).localeCompare(txt(b.contrato_criado)))
    for (const r of emOrdem) {
      const criado = txt(r.contrato_criado)
      if (!criado) continue
      a1PorContrato.set(txt(r.contract_number), a1Da({ cpf: r.cpf, criadoEm: criado, externo: channelOf(r.canal) === 'externo' }))
    }
  }
  for (const r of rows) {
    const contrato = txt(r.contract_number)
    if (!contrato || out.has(contrato)) continue
    const criado = txt(r.contrato_criado) || null
    const aberto = txt(r.aberto) || null
    const agendamento = txt(r.agendamento) || null
    const alocacao = txt(r.primeira_alocacao) || null
    const channel = channelOf(r.canal)
    const oldContract = (horasCorridas(criado, aberto) ?? 0) > OLD_CONTRACT_HOURS

    let saleHours = null
    let saleNote = null
    const m = a1PorContrato.get(contrato) ?? null
    if (oldContract) saleNote = 'contrato antigo, sem venda nova'
    else if (channel !== 'externo') saleNote = channel === 'interno' ? 'venda interna' : `canal ${channel}`
    else if (!a1Da) saleNote = 'sem dado do uMov'
    else if (m?.a1) {
      saleHours = arred(horasUteis(m.a1, criado))
      if (saleHours === null) saleNote = 'envio no uMov depois do cadastro'
    } else saleNote = `sem A1: ${m?.motivo ?? 'não encontrado'}`

    const bkoStart = oldContract ? aberto : criado
    const bkoHours = agendamento ? arred(horasUteis(bkoStart, agendamento)) : null
    const installHours = agendamento && alocacao ? arred(horasCorridas(agendamento, alocacao)) : null

    out.set(contrato, {
      protocol: txt(r.protocolo),
      channel,
      oldContract,
      saleHours,
      saleNote,
      bkoHours,
      installHours,
      firstSlot: txt(r.agenda_1a) || null,
      early: isEarly(alocacao, r.agenda_1a),
      installNote: installHours !== null ? null
        : !agendamento ? 'sem agendamento'
        : !alocacao ? 'sem alocação do patrimônio'
        : 'alocação antes do agendamento',
    })
  }
  return out
}
