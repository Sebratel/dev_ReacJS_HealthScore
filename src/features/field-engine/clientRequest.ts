// ─────────────────────────────────────────────────────────────────────────
// Agendamento a pedido do cliente — item M7 (decidido em 05/11/2026).
//
// Protocolo de manutenção marcado "a pedido do cliente" (checklist; sem ele, a
// máscara do relato; a partir de 01/11/2026 só o checklist) tem um de três
// desfechos, calculados na query Q_FIELD_CLIENT_REQ:
//   ok     — sem improdutiva e encerrado no dia agendado: conta A FAVOR, o
//            atraso não conta e o protocolo sai da Média de SLA;
//   neutro — o cliente remarcou (improdutiva do cliente, que já soma pela
//            tabela de pesos): o atraso não conta e sai da média, sem bônus;
//   falha  — improdutiva da empresa ou encerrado depois do dia agendado: é
//            protocolo normal (atraso conta, entra na média) e conta CONTRA.
// Pontos por protocolo, somados, com limite (+5 a favor, −9 contra).
// ─────────────────────────────────────────────────────────────────────────

export interface ClientRequestInfo {
  ok: number
  falha: number
  neutro: number
  atrasosPerdoados: number
  /** Média de SLA (dias) sem os protocolos ok/neutro; null = não sobrou protocolo encerrado. */
  avgSlaRestante: number | null
}

interface WithClientReq {
  slaLateCount: number
  avgSlaDays: number | null
  clientReq?: ClientRequestInfo
}

export const CLIENT_REQ_LIMITS = { min: -9, max: 5 }

export const CLIENT_REQ_INDICES = [
  { key: 'atendido', label: 'Atendido no dia que o cliente pediu (por protocolo)', points: 3 },
  { key: 'falha', label: 'Não atendido: improdutiva da empresa ou encerrado depois do dia pedido (por protocolo)', points: -3 },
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
