// ─────────────────────────────────────────────────────────────────────────
// Motor de horas úteis do BKO (item M8, 06/11/2026). Cópia de
// `server/src/sla/horasUteis.js` do dashboard comercial (projeto SLA BKO), a
// mesma régua da tabela Calendario do Power BI:
//   segunda a sexta ... 08:00–21:00  (13 h)
//   sábado ............ 08:00–17:00  (9 h)
//   feriado ........... 08:00–17:00  (9 h, plantão — o tempo NÃO pausa)
//   domingo ........... não conta    (inclusive domingo que cai em feriado)
//
// TEMPO É "PAREDE", SEM FUSO: as datas chegam como texto 'YYYY-MM-DD HH:MM:SS'
// no horário de Brasília (Voalle via to_char, Data Hub já vem assim) e viram
// minutos de um relógio fictício em UTC, que só serve para subtrair.
// ─────────────────────────────────────────────────────────────────────────
import { conjuntoFeriados } from './feriados.mjs'

const RE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/
// o `aprovado_em` do uMov vem no formato brasileiro: '21/09/2026 20:50'
const RE_BR = /^(\d{2})\/(\d{2})\/(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/

/** Qualquer um dos dois formatos → 'YYYY-MM-DD HH:MM:SS'. `null` se não for data. */
export function normalizarData(texto) {
  if (!texto) return null
  const t = String(texto).trim()
  let m = RE.exec(t)
  if (m) {
    const [, a, me, d, h = '00', mi = '00', s = '00'] = m
    return `${a}-${me}-${d} ${h}:${mi}:${s}`
  }
  m = RE_BR.exec(t)
  if (m) {
    const [, d, me, a, h = '00', mi = '00', s = '00'] = m
    return `${a}-${me}-${d} ${h}:${mi}:${s}`
  }
  return null
}

/** Texto local → minutos (relógio fictício). `null` se não for data. */
export function paraMinutos(texto) {
  const n = normalizarData(texto)
  if (!n) return null
  const [, a, me, d, h, mi, s] = RE.exec(n)
  const ms = Date.UTC(+a, +me - 1, +d, +h, +mi, +s)
  return Number.isNaN(ms) ? null : ms / 60000
}

const DIA = 1440

let cacheFeriados = { chave: null, conjunto: new Set() }
function feriadosEntre(anoDe, anoAte) {
  const chave = `${anoDe}-${anoAte}`
  if (cacheFeriados.chave !== chave) cacheFeriados = { chave, conjunto: conjuntoFeriados(`${anoDe}`, `${anoAte}`) }
  return cacheFeriados.conjunto
}

/** Janela de expediente de um dia, em minutos desde a meia-noite. `semana`: 0 = domingo … 6 = sábado. */
export function janelaDoDia(isoData, semana, feriados) {
  if (semana === 0) return null // domingo: pausa, vence o feriado
  if (feriados.has(isoData)) return [8 * 60, 17 * 60] // plantão
  if (semana === 6) return [8 * 60, 17 * 60] // sábado
  return [8 * 60, 21 * 60] // segunda a sexta
}

/**
 * Horas úteis entre dois instantes (texto local). `null` se faltar uma ponta ou
 * se o fim vier antes do início: intervalo negativo é dado inconsistente, e
 * zerá-lo esconderia o problema dentro da média.
 */
export function horasUteis(inicio, fim, { feriados = null } = {}) {
  const a = paraMinutos(inicio)
  const b = paraMinutos(fim)
  if (a === null || b === null || b < a) return null
  if (a === b) return 0
  const conj = feriados || feriadosEntre(new Date(a * 60000).getUTCFullYear(), new Date(b * 60000).getUTCFullYear())
  let total = 0
  for (let dia = Math.floor(a / DIA) * DIA; dia < b; dia += DIA) {
    const d = new Date(dia * 60000)
    const janela = janelaDoDia(d.toISOString().slice(0, 10), d.getUTCDay(), conj)
    if (!janela) continue
    const ini = Math.max(a, dia + janela[0])
    const fi = Math.min(b, dia + janela[1])
    if (fi > ini) total += fi - ini
  }
  return Math.round((total / 60) * 1e6) / 1e6
}

/** Horas de relógio (corridas). `null` se faltar uma ponta ou se o fim vier antes do início. */
export function horasCorridas(inicio, fim) {
  const a = paraMinutos(inicio)
  const b = paraMinutos(fim)
  if (a === null || b === null || b < a) return null
  return Math.round(((b - a) / 60) * 1e6) / 1e6
}
