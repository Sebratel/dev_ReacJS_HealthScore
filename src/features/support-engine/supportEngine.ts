import type {
  RealClient, RelationshipScoreFactor,
  SupportEngineConfig, SupportEngineData, SupportEngineScore,
} from '@/types'
import { DEFAULT_SUPPORT_CONFIG, SUPPORT_RANGES } from './supportConfig'
import { scoreToHealthClass } from '@/utils/health'
import { clientExposureMonths, fmtRate, protocolsPerMonth } from '@/features/field-engine/exposure'

const clamp = (v: number) => Math.min(100, Math.max(0, Math.round(v)))
const round1 = (v: number) => parseFloat(v.toFixed(1))

export function buildSupportScores(clients: RealClient[], config: SupportEngineConfig): SupportEngineScore[] {
  const indicator = config.indicators.protocolCount
  return clients.map((c) => {
    const s = c.support
    const contacts = s?.contacts ?? 0
    // A exposição já vem limitada à janela da RG-01 (12 meses fechados + o mês
    // corrente, ou seja, até 13 meses no fim do mês).
    const rate = protocolsPerMonth(contacts, Math.min(13, clientExposureMonths(c)))
    const range = SUPPORT_RANGES.find((r) => rate <= r.max)!
    const index = indicator.mode === 'manual' ? indicator.indices.find((i) => i.key === range.key) : undefined
    const points = contacts > 0 ? index?.points ?? 0 : 0
    const factors: RelationshipScoreFactor[] = points
      ? [{ label: `Acionamentos: ${index!.label}`, points, impact: points > 0 ? 'positive' : 'negative' }]
      : []
    const healthScore = clamp(100 + points)
    const churnRisk = clamp(100 - healthScore)
    const corCount = s?.contactsCor ?? 0
    return {
      customerId: c.clientId,
      customerName: c.name,
      contractNumber: c.contractNumber,
      city: c.city,
      plan: c.plan,
      monthlyValue: c.monthlyValue,
      protocolCount: contacts,
      monthlyRate: rate,
      corCount,
      supportCount: contacts - corCount,
      isaCount: s?.contactsIsa ?? 0,
      openCount: s?.contactsOpen ?? 0,
      failureCount: s?.failures ?? 0,
      protocols: s?.protocols ?? [],
      healthScore,
      churnRisk,
      revenueRisk: (churnRisk / 100) * c.monthlyValue,
      classification: scoreToHealthClass(healthScore),
      factors,
      positiveFactors: factors.filter((f) => f.impact === 'positive'),
      negativeFactors: factors.filter((f) => f.impact === 'negative'),
      indicators: [
        { key: 'protocolCount', label: indicator.label, value: `${contacts} no período · ${fmtRate(rate)}`, points },
        { key: 'team', label: 'Por equipe', value: `Suporte ${contacts - corCount} · COR ${corCount}`, points: 0 },
        { key: 'failures', label: 'Falhas', value: `${s?.failures ?? 0}`, points: 0 },
        { key: 'isa', label: 'Abertos pela ISA', value: `${s?.contactsIsa ?? 0}`, points: 0 },
        { key: 'open', label: 'Ainda em aberto', value: `${s?.contactsOpen ?? 0}`, points: 0 },
      ],
    }
  })
}

export function buildSupportEngineData(
  clients: RealClient[],
  config: SupportEngineConfig = DEFAULT_SUPPORT_CONFIG,
): SupportEngineData {
  const scores = buildSupportScores(clients, config)
  const n = Math.max(1, scores.length)
  const sum = (pick: (s: SupportEngineScore) => number) => scores.reduce((a, s) => a + pick(s), 0)

  const cities = new Map<string, { score: number; risk: number; count: number }>()
  const types = new Map<string, number>()
  for (const s of scores) {
    const e = cities.get(s.city) ?? { score: 0, risk: 0, count: 0 }
    e.score += s.healthScore; e.risk += s.churnRisk; e.count++
    cities.set(s.city, e)
    for (const p of s.protocols) if (p.type) types.set(p.type, (types.get(p.type) ?? 0) + 1)
  }

  return {
    scores,
    avgHealthScore: round1(sum((s) => s.healthScore) / n),
    avgChurnRisk: round1(sum((s) => s.churnRisk) / n),
    totalRevenueRisk: sum((s) => s.revenueRisk),
    criticalCount: scores.filter((s) => s.classification === 'critical').length,
    highRiskCount: scores.filter((s) => s.classification === 'high_risk').length,
    withProtocols: scores.filter((s) => s.protocolCount > 0).length,
    penalized: scores.filter((s) => s.healthScore < 100).length,
    totalProtocols: sum((s) => s.protocolCount),
    totalCor: sum((s) => s.corCount),
    totalIsa: sum((s) => s.isaCount),
    totalOpen: sum((s) => s.openCount),
    cityBreakdown: [...cities.entries()]
      .map(([city, v]) => ({ city, avgScore: round1(v.score / v.count), avgRisk: round1(v.risk / v.count), count: v.count }))
      .sort((a, b) => b.count - a.count).slice(0, 12),
    typeBreakdown: [...types.entries()]
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count).slice(0, 12),
  }
}
