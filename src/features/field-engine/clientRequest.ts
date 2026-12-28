// ─────────────────────────────────────────────────────────────────────────
// Agendamento a pedido do cliente — item M7 (decidido em 05/11/2026).
//
// Protocolo de manutenção marcado "a pedido do cliente" (checklist; sem ele, a
// máscara do relato; a partir de 01/11/2026 só o checklist) tem um de três
// desfechos, calculados na query Q_FIELD_CLIENT_REQ:
//   ok     — sem improdutiva da empresa e encerrado no dia agendado: 0 ponto,
//            e o atraso não conta;
//   falha  — improdutiva da empresa ou encerrado depois do dia agendado: o
//            atraso conta e o protocolo vale −5.
// PMO, 26/12/2026: atendido = 0 e não atendido = −5; o desfecho "remarcado
// pelo cliente" saiu (o checklist não registra a remarcação: a data agendada
// lida é a atual). TODO protocolo a pedido do cliente sai da Média de SLA.
// Pontos por protocolo, somados, com limite de −10.
// ─────────────────────────────────────────────────────────────────────────

export interface ClientRequestInfo {
  ok: number
  falha: number
  neutro: number
  atrasosPerdoados: number
  /** Média de SLA (dias) sem os protocolos a pedido do cliente; null = não sobrou protocolo encerrado. */
  avgSlaRestante: number | null
}

interface WithClientReq {
  slaLateCount: number
  avgSlaDays: number | null
  clientReq?: ClientRequestInfo
}

export const CLIENT_REQ_LIMITS = { min: -10, max: 0 }

export const CLIENT_REQ_INDICES = [
  { key: 'atendido', label: 'Atendido no dia que o cliente pediu (por protocolo)', points: 0 },
  { key: 'falha', label: 'Não atendido: improdutiva da empresa ou encerrado depois do dia pedido (por protocolo)', points: -5 },
]

/** SLAs atrasados que contam: tira os atrasos dos protocolos ok/neutro. */
export const effectiveSlaLate = (c: WithClientReq) =>
  Math.max(0, c.slaLateCount - (c.clientReq?.atrasosPerdoados ?? 0))

/** Média de SLA que conta; null = sem protocolo encerrado que conte (só em aberto ou só perdoados) — sem nota. */
export const effectiveAvgSla = (c: WithClientReq): number | null =>
  c.clientReq ? c.clientReq.avgSlaRestante : c.avgSlaDays

export function scoreClientRequest(
  info: ClientRequestInfo | undefined,
  indices: { key: string; label: string; points: number }[],
): { total: number; factors: { label: string; points: number }[] } {
  const factors: { label: string; points: number }[] = []
  if (!info) return { total: 0, factors }
  const pts = (k: string) => indices.find((i) => i.key === k)?.points ?? 0
  let pos = 0
  let neg = 0
  for (const [k, n] of [['atendido', info.ok], ['falha', info.falha]] as const) {
    const p = pts(k) * n
    if (!n || !p) continue
    const idx = indices.find((i) => i.key === k)!
    factors.push({ label: `Pedido do cliente: ${idx.label} ×${n}`, points: p })
    if (p > 0) pos += p
    else neg += p
  }
  const posC = Math.min(pos, CLIENT_REQ_LIMITS.max)
  const negC = Math.max(neg, CLIENT_REQ_LIMITS.min)
  if (posC !== pos) factors.push({ label: `Pedido do cliente: limite de +${CLIENT_REQ_LIMITS.max}`, points: posC - pos })
  if (negC !== neg) factors.push({ label: `Pedido do cliente: limite de ${CLIENT_REQ_LIMITS.min}`, points: negC - neg })
  return { total: posC + negC, factors }
}

export function fmtClientRequest(info: ClientRequestInfo | undefined): string {
  if (!info) return '—'
  const parts = []
  if (info.ok) parts.push(`${info.ok} atendido${info.ok > 1 ? 's' : ''} no dia`)
  if (info.falha) parts.push(`${info.falha} não atendido${info.falha > 1 ? 's' : ''}`)
  if (info.neutro) parts.push(`${info.neutro} remarcado${info.neutro > 1 ? 's' : ''} pelo cliente`)
  return parts.join(' · ') || '—'
}
