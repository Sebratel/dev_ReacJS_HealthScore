import type {
  NetworkEngineConfig,
  NetworkIndicatorConfig,
  NetworkIndicatorKey,
} from '@/types'

export const NET_INDICATOR_ORDER: NetworkIndicatorKey[] = [
  'massiveCount', 'avgOffline', 'slaOverage',
  'site', 'concentrator', 'accessPoint', 'splitter', 'slot', 'pon',
]

interface Range { key: string; label: string; max: number; defaultPoints: number }

export function bucketByMax(value: number, ranges: Range[]): { key: string; label: string } {
  const r = ranges.find((x) => value <= x.max) ?? ranges[ranges.length - 1]
  return { key: r.key, label: r.label }
}

// Eventos de massiva (tabela da PMO, 26/12/2026). Janela de 12 meses do
// calendário que termina no mês de referência (carga, ou cancelamento): a
// carga entrega `netMassiveMonths` com 12 posições, [0] = mês de referência.
// O contrato fica com a PIOR linha em que se encaixa (não soma).
export interface MassiveEventRule { key: string; label: string; defaultPoints: number }

export const MASSIVE_EVENT_RULES: MassiveEventRule[] = [
  { key: 'none', label: 'Nenhuma massiva em 12 meses', defaultPoints: 0 },
  { key: 'ev1-6m', label: 'Eventual: 1 massiva em 6 meses', defaultPoints: -5 },
  { key: 'ev2-6m', label: 'Eventual: 2 massivas em 6 meses', defaultPoints: -10 },
  { key: 'ev3-9m', label: 'Eventual: 3 massivas em 9 meses', defaultPoints: -15 },
  { key: 'ev4-12m', label: 'Eventual: 4 massivas em 12 meses', defaultPoints: -20 },
  { key: 'ev5-12m', label: 'Eventual: 5 ou mais massivas em 12 meses', defaultPoints: -25 },
  { key: 'rec-same', label: 'Recorrente: 2 ou mais no mesmo mês', defaultPoints: -15 },
  { key: 'rec-2m', label: 'Recorrente: 2 meses seguidos', defaultPoints: -20 },
  { key: 'rec-3m', label: 'Recorrente: 3 meses seguidos', defaultPoints: -25 },
  { key: 'rec-4m', label: 'Recorrente: 4 meses seguidos', defaultPoints: -30 },
  { key: 'rec-5m', label: 'Recorrente: 5 meses seguidos', defaultPoints: -35 },
  { key: 'rec-6m', label: 'Recorrente: 6 ou mais meses seguidos', defaultPoints: -40 },
  { key: 'spread-12m', label: 'Pelo menos 2 massivas espalhadas em 12 meses', defaultPoints: -5 },
  { key: 'old', label: '1 massiva há mais de 6 meses', defaultPoints: 0 },
]

/** Linhas da tabela em que o contrato se encaixa (antes de escolher a pior). */
export function massiveEventMatches(months: number[] | undefined): string[] {
  const m = Array.from({ length: 12 }, (_, i) => Number(months?.[i]) || 0)
  const sum = (n: number) => m.slice(0, n).reduce((a, b) => a + b, 0)
  const n6 = sum(6), n9 = sum(9), n12 = sum(12)
  if (n12 === 0) return ['none']
  const out: string[] = []
  if (n6 >= 1) out.push('ev1-6m')
  if (n6 >= 2) out.push('ev2-6m')
  if (n9 >= 3) out.push('ev3-9m')
  if (n12 >= 4) out.push('ev4-12m')
  if (n12 >= 5) out.push('ev5-12m')
  if (n12 >= 2) out.push('spread-12m')
  if (m.some((x) => x >= 2)) out.push('rec-same')
  // Maior sequência de meses seguidos com massiva (cada mês com ao menos 1).
  let run = 0, best = 0
  for (const x of m) { run = x > 0 ? run + 1 : 0; best = Math.max(best, run) }
  if (best >= 2) out.push(`rec-${Math.min(best, 6)}m`)
  if (!out.length) out.push('old')
  return out
}

/** Chave da pior linha (mais negativa) com os pontos da config; empate = a primeira da tabela. */
export function massiveEventKey(months: number[] | undefined, pointsOf?: (key: string) => number): string {
  const pts = pointsOf ?? ((k: string) => MASSIVE_EVENT_RULES.find((r) => r.key === k)?.defaultPoints ?? 0)
  const order = MASSIVE_EVENT_RULES.map((r) => r.key)
  return massiveEventMatches(months)
    .sort((a, b) => pts(a) - pts(b) || order.indexOf(a) - order.indexOf(b))[0]
}

// Teto do módulo (PMO): a soma do pior caso dos indicadores não passa de 100.
// Eventos −40 (tabela da PMO, mantida) + SLA médio −33 + atraso −27 = −100.
// SLA médio e atraso foram reduzidos na mesma proporção (×0,545) em 26/12/2026;
// antes eram −60 e −50.

// SLA médio offline (minutos) nas massivas da janela — event_identified_at → closed_at
export const OFFLINE_RANGES: Range[] = [
  { key: '<=30m', label: '≤ 30 min', max: 30, defaultPoints: 0 },
  { key: '30-60m', label: '30 a 60 min', max: 60, defaultPoints: -8 },
  { key: '1-2h', label: '1 a 2 horas', max: 120, defaultPoints: -16 },
  { key: '2-4h', label: '2 a 4 horas', max: 240, defaultPoints: -25 },
  { key: '4h+', label: '4+ horas', max: Infinity, defaultPoints: -33 },
]

// Atraso de SLA (minutos) nas massivas da janela — closed_at − expected_close_at
export const OVERAGE_RANGES: Range[] = [
  { key: '0', label: 'No prazo', max: 0, defaultPoints: 5 },
  { key: '<=30m', label: 'Atraso ≤ 30 min', max: 30, defaultPoints: -3 },
  { key: '30-60m', label: 'Atraso 30 a 60 min', max: 60, defaultPoints: -8 },
  { key: '1-2h', label: 'Atraso 1 a 2 h', max: 120, defaultPoints: -16 },
  { key: '2h+', label: 'Atraso 2+ h', max: Infinity, defaultPoints: -27 },
]

const rangeIndices = (rs: Range[]) => rs.map((r) => ({ key: r.key, label: r.label, points: r.defaultPoints }))

export const DEFAULT_NETWORK_CONFIG: NetworkEngineConfig = {
  indicators: {
    massiveCount: {
      key: 'massiveCount', label: 'Eventos de Massiva', dynamic: false, mode: 'manual',
      description: 'Massivas no splitter do contrato nos últimos 12 meses (até o mês da carga, ou do cancelamento), por mês do calendário. Eventual = quantidade em 6, 9 ou 12 meses; recorrente = 2 ou mais no mesmo mês ou massiva em meses seguidos. Vale a pior linha em que o contrato se encaixa.',
      indices: MASSIVE_EVENT_RULES.map((r) => ({ key: r.key, label: r.label, points: r.defaultPoints })),
      query: 'SELECT splitter_code, mês, count(*) FROM massiva_history_splitters … GROUP BY splitter_code, mês;',
    },
    avgOffline: {
      key: 'avgOffline', label: 'SLA Médio (offline)', dynamic: false, mode: 'manual',
      description: 'Pontuação pelo tempo médio fora do ar (event_identified_at → closed_at) das massivas dos últimos 12 meses.',
      indices: rangeIndices(OFFLINE_RANGES),
      query: 'SELECT avg(closed_at − event_identified_at) FROM massiva_history;',
    },
    slaOverage: {
      key: 'slaOverage', label: 'Atraso de SLA', dynamic: false, mode: 'manual',
      description: 'Pontuação pelo atraso médio das massivas dos últimos 12 meses que estouraram o prazo (closed_at − expected_close_at).',
      indices: rangeIndices(OVERAGE_RANGES),
      query: 'SELECT avg(closed_at − expected_close_at) WHERE closed_at > expected_close_at;',
    },
    // ── Infraestrutura (categóricos dinâmicos, sincronizados do snapshot) ──
    // Começam vazios; store.syncNetworkLists preenche os índices com os valores
    // reais da base, preservando as pontuações já configuradas.
    site: {
      key: 'site', label: 'Site / POP', dynamic: true, mode: 'manual', indices: [],
      description: 'Pontuação por site (POP) que atende o contrato.',
      query: 'SELECT as2.title site, count(*) FROM authentication_sites as2 GROUP BY as2.title;',
    },
    concentrator: {
      key: 'concentrator', label: 'Concentrador (OLT)', dynamic: true, mode: 'manual', indices: [],
      description: 'Pontuação por concentrador/OLT do contrato.',
      query: 'SELECT ac2.title concentrator, count(*) FROM authentication_concentrators ac2 GROUP BY ac2.title;',
    },
    accessPoint: {
      key: 'accessPoint', label: 'Ponto de Acesso', dynamic: true, mode: 'manual', indices: [],
      description: 'Pontuação por ponto de acesso (AP) do contrato.',
      query: 'SELECT aap.title access_point, count(*) FROM authentication_access_points aap GROUP BY aap.title;',
    },
    splitter: {
      key: 'splitter', label: 'Splitter', dynamic: true, mode: 'manual', indices: [],
      description: 'Pontuação por splitter que atende o contrato.',
      query: 'SELECT as3.title splitter, count(*) FROM authentication_splitters as3 GROUP BY as3.title;',
    },
    slot: {
      key: 'slot', label: 'Slot (OLT)', dynamic: true, mode: 'manual', indices: [],
      description: 'Pontuação por slot da OLT do contrato.',
      query: "SELECT ac.slot_olt slot, count(*) FROM authentication_contracts ac GROUP BY ac.slot_olt;",
    },
    pon: {
      key: 'pon', label: 'Porta PON', dynamic: true, mode: 'manual', indices: [],
      description: 'Pontuação por porta PON do contrato.',
      query: "SELECT ac.port_olt pon, count(*) FROM authentication_contracts ac GROUP BY ac.port_olt;",
    },
  },
}

export function cloneDefaultNetworkConfig(): NetworkEngineConfig {
  return {
    indicators: Object.fromEntries(
      Object.entries(DEFAULT_NETWORK_CONFIG.indicators).map(([k, v]) => [
        k, { ...v, indices: v.indices.map((i) => ({ ...i })) },
      ]),
    ) as Record<NetworkIndicatorKey, NetworkIndicatorConfig>,
  }
}
