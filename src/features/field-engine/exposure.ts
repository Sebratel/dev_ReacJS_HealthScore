// ─────────────────────────────────────────────────────────────────────────
// Item M2 (decidido em 03/11/2026): Manutenção pontua protocolos POR MÊS de
// exposição, não a contagem absoluta.
//
// Exposição = meses entre o início da janela de protocolos (data do contrato ou
// início da janela, o que for mais recente) e o fim da janela (data da carga;
// na coorte, a data de corte ou o cancelamento). Piso de 1 mês no divisor:
// 2 protocolos num contrato de 2 meses = 1,0/mês; o mesmo número em 10 meses =
// 0,2/mês. Cliente novo com protocolo pesa mais — é o que se quer achar.
// ─────────────────────────────────────────────────────────────────────────

export const MIN_EXPOSURE_MONTHS = 1
const DAYS_PER_MONTH = 30.44

// Espelha FROM_DATE de scripts/queries/registry.mjs (teste garante igualdade).
export const PROTOCOL_WINDOW_START = '2026-01-01'

const toTime = (d: string | Date) => (d instanceof Date ? d.getTime() : new Date(d.length === 10 ? `${d}T00:00:00Z` : d).getTime())

/** Meses (fracionários, ≥ 0) entre max(contrato, início da janela) e o fim da janela. */
export function exposureMonths(contractDate: string | null | undefined, windowStart: string, windowEnd: string | Date): number {
  const start = Math.max(toTime(windowStart), contractDate ? toTime(contractDate) : -Infinity)
  const end = toTime(windowEnd)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0
  return (end - start) / 86_400_000 / DAYS_PER_MONTH
}

/** Protocolos por mês, com piso de exposição. */
export function protocolsPerMonth(count: number, exposure: number): number {
  if (!count) return 0
  return count / Math.max(exposure, MIN_EXPOSURE_MONTHS)
}

/** Exposição do cliente: a calculada pela carga; sem ela (snapshot antigo), estima até hoje. */
export function clientExposureMonths(c: { protocolExposureMonths?: number; contractDate: string | null }): number {
  if (typeof c.protocolExposureMonths === 'number') return c.protocolExposureMonths
  return exposureMonths(c.contractDate, PROTOCOL_WINDOW_START, new Date())
}

export function clientProtocolRate(c: { protocolCount: number; protocolExposureMonths?: number; contractDate: string | null }): number {
  return protocolsPerMonth(c.protocolCount, clientExposureMonths(c))
}

/** "1,0/mês" — para a tela. */
export const fmtRate = (r: number) => `${r.toFixed(r >= 1 ? 1 : 2).replace('.', ',')}/mês`
