import type {
  RealClient,
  InstallationEngineScore, InstallationEngineData, InstallationScoreFactor,
  InstallationEngineConfig, InstallationIndicatorSummary, InstallationIndicatorKey,
} from '@/types'
import {
  DEFAULT_INSTALLATION_CONFIG, INSTALL_INDICATOR_ORDER, bucketByMax,
  SALE_TO_REGISTER_RANGES, BKO_TIME_RANGES, DELIVERY_TIME_RANGES, slaBucketKey,
} from './installationConfig'
import { scoreToHealthClass } from '@/utils/health'
import { scoreImprodutives, fmtImprodCodes } from '@/utils/improdutive'
const clamp = (v: number, min = 0, max = 100) => Math.min(max, Math.max(min, Math.round(v)))

/** "5,6 h úteis", "— (venda interna)" ou "30,0 h corridas (contrato antigo…)". */
export function fmtJourneyHours(h: number | null, kind: 'úteis' | 'corridas', note: string | null): string {
  if (h === null || h === undefined) return `— (${note ?? 'sem dado'})`
  const v = `${h.toFixed(1).replace('.', ',')} h ${kind}`
  return note ? `${v} (${note})` : v
}

function scoreClient(c: RealClient, config: InstallationEngineConfig) {
  const factors: InstallationScoreFactor[] = []
  let v = 100
  const ind = config.indicators
  const byKey: Partial<Record<InstallationIndicatorKey, number>> = {}

  const range = (key: InstallationIndicatorKey, bucketKey: string, prefix: string) => {
    const indicator = ind[key]
    if (!indicator || indicator.mode !== 'manual') return
    const idx = indicator.indices.find((i) => i.key === bucketKey)
    if (idx && idx.points) {
      factors.push({ label: `${prefix}: ${idx.label}`, points: idx.points, impact: idx.points >= 0 ? 'positive' : 'negative' })
      byKey[key] = (byKey[key] ?? 0) + idx.points
      v += idx.points
    }
  }
  const multi = (key: InstallationIndicatorKey, values: string[], prefix: string) => {
    const indicator = ind[key]
    if (!indicator || indicator.mode !== 'manual') return
    for (const val of values) {
      const idx = indicator.indices.find((i) => i.key === val)
      if (idx && idx.points) {
        factors.push({ label: `${prefix}: ${idx.label}`, points: idx.points, impact: idx.points >= 0 ? 'positive' : 'negative' })
        byKey[key] = (byKey[key] ?? 0) + idx.points
        v += idx.points
      }
    }
  }

  // Alterações de Agendamento fica só informativo (não pontua); a remarcação é
  // medida pelas improdutivas (empresa −, cliente +).
  {
    const indicator = ind.improdutive
    if (indicator && indicator.mode === 'manual') {
      const imp = scoreImprodutives(c.installImprodCodes, indicator.indices)
      for (const f of imp.factors) factors.push({ ...f, impact: f.points >= 0 ? 'positive' : 'negative' })
      if (imp.total) { byKey.improdutive = imp.total; v += imp.total }
    }
  }
  // Reagendamentos sem improdutiva (PMO, 26/12/2026): −1 por protocolo.
  {
    const indicator = ind.reschedule
    const n = c.installReagProtocols ?? 0
    if (indicator && indicator.mode === 'manual' && n > 0) {
      const per = indicator.indices.find((i) => i.key === 'protocolo')?.points ?? 0
      if (per) {
        factors.push({ label: `Reagendamentos sem improdutiva: ${n} protocolo${n > 1 ? 's' : ''} × ${per}`, points: per * n, impact: per > 0 ? 'positive' : 'negative' })
        byKey.reschedule = per * n
        v += per * n
      }
    }
  }
  // M8/M12: trechos da jornada da 1ª instalação. Sem valor (null) = neutro.
  const j = c.installJourney
  if (j?.saleHours != null) range('saleToRegister', bucketByMax(j.saleHours, SALE_TO_REGISTER_RANGES).key, 'Venda→cadastro')
  if (j?.bkoHours != null) range('bkoTime', bucketByMax(j.bkoHours, BKO_TIME_RANGES).key, 'Cadastro→agendamento')
  if (j?.installHours != null) range('deliveryTime', bucketByMax(j.installHours, DELIVERY_TIME_RANGES).key, 'Agendamento→instalação')
  // SLA: sem atraso e 1ª instalação antecipada (dia ou turno antes do 1º agendamento) = +10.
  // Sem protocolo no escopo (contrato só com improdutiva), o SLA fica sem leitura, como na Manutenção.
  if (c.installProtocols > 0) range('slaOverdue', slaBucketKey(c.installSlaLateCount, c.installJourney?.early), 'SLA')
  multi('technician', c.installTechnicians, 'Técnico')

  const healthScore = clamp(v)
  const churnRisk = clamp(100 - healthScore)
  return {
    healthScore, churnRisk,
    revenueRisk: (churnRisk / 100) * c.monthlyValue,
    classification: scoreToHealthClass(healthScore),
    factors,
    positive: factors.filter((f) => f.impact === 'positive'),
    negative: factors.filter((f) => f.impact === 'negative'),
    byKey,
  }
}

export function buildEngineScores(clients: RealClient[], config: InstallationEngineConfig): InstallationEngineScore[] {
  const labelOf = (k: InstallationIndicatorKey) => config.indicators[k]?.label ?? k
  return clients.map((c) => {
    const s = scoreClient(c, config)
    const j = c.installJourney
    const realValue: Record<InstallationIndicatorKey, string> = {
      scheduleCount: `${c.installScheduleCount} (informativo)`,
      reschedule: c.installReagProtocols ? `${c.installReagProtocols} protocolo${c.installReagProtocols > 1 ? 's' : ''} com mais reagendamentos que improdutivas` : '—',
      improdutive: fmtImprodCodes(c.installImprodCodes),
      saleToRegister: !j ? '— (sem 1ª instalação no período)' : fmtJourneyHours(j.saleHours, 'úteis', j.saleNote),
      bkoTime: !j ? '— (sem 1ª instalação no período)' : fmtJourneyHours(j.bkoHours, 'úteis', j.bkoHours === null ? 'sem agendamento' : j.oldContract ? 'contrato antigo: desde a abertura do protocolo' : null),
      deliveryTime: !j ? '— (sem 1ª instalação no período)' : fmtJourneyHours(j.installHours, 'corridas', j.installNote),
      slaOverdue: c.installProtocols === 0 ? '— (sem protocolo no período)' : !c.installSlaLateCount && j?.early ? '0 (antecipado)' : `${c.installSlaLateCount}`,
      technician: c.installTechnicians.length ? c.installTechnicians.join(', ') : '—',
    }
    const indicators = INSTALL_INDICATOR_ORDER.filter((k) => config.indicators[k]).map((key) => ({
      key, label: labelOf(key), value: realValue[key], points: s.byKey[key] ?? 0,
    }))
    return {
      customerId: c.clientId,
      customerName: c.name,
      contractNumber: c.contractNumber,
      city: c.city,
      plan: c.plan,
      monthlyValue: c.monthlyValue,
      protocolCount: c.installProtocols,
      scheduleCount: c.installScheduleCount,
      slaLateCount: c.installSlaLateCount,
      avgSlaDays: c.installAvgSlaDays,
      saleToScheduleDays: c.installSaleToScheduleDays,
      journey: c.installJourney,
      technicians: c.installTechnicians,
      healthScore: s.healthScore,
      churnRisk: s.churnRisk,
      revenueRisk: s.revenueRisk,
      classification: s.classification,
      factors: s.factors,
      positiveFactors: s.positive,
      negativeFactors: s.negative,
      indicators,
    }
  })
}

function buildIndicatorSummary(config: InstallationEngineConfig): InstallationIndicatorSummary[] {
  return INSTALL_INDICATOR_ORDER.filter((key) => config.indicators[key]).map((key) => {
    const ind = config.indicators[key]
    return { key, label: ind.label, mode: ind.mode, totalIndices: ind.indices.length, configuredCount: ind.indices.filter((i) => i.points !== 0).length }
  })
}

export function buildInstallationEngineData(
  clients: RealClient[],
  config: InstallationEngineConfig = DEFAULT_INSTALLATION_CONFIG,
): InstallationEngineData {
  const scores = buildEngineScores(clients, config)
  const n = Math.max(1, scores.length)

  const avgHealthScore = scores.reduce((a, s) => a + s.healthScore, 0) / n
  const avgChurnRisk = scores.reduce((a, s) => a + s.churnRisk, 0) / n
  const totalRevenueRisk = scores.reduce((a, s) => a + s.revenueRisk, 0)
  const criticalCount = scores.filter((s) => s.classification === 'critical').length
  const highRiskCount = scores.filter((s) => s.classification === 'high_risk').length
  const withInstall = scores.filter((s) => s.protocolCount > 0).length

  const cityMap = new Map<string, { scoreSum: number; riskSum: number; count: number }>()
  scores.forEach((s) => {
    const e = cityMap.get(s.city) ?? { scoreSum: 0, riskSum: 0, count: 0 }
    e.scoreSum += s.healthScore; e.riskSum += s.churnRisk; e.count++
    cityMap.set(s.city, e)
  })
  const cityBreakdown = Array.from(cityMap.entries())
    .map(([city, vv]) => ({ city, avgScore: parseFloat((vv.scoreSum / vv.count).toFixed(1)), avgRisk: parseFloat((vv.riskSum / vv.count).toFixed(1)), count: vv.count }))
    .sort((a, b) => b.count - a.count).slice(0, 12)

  const techMap = new Map<string, { scoreSum: number; count: number }>()
  scores.forEach((s) => {
    for (const t of s.technicians) {
      const e = techMap.get(t) ?? { scoreSum: 0, count: 0 }
      e.scoreSum += s.healthScore; e.count++
      techMap.set(t, e)
    }
  })
  const technicianBreakdown = Array.from(techMap.entries())
    .map(([technician, vv]) => ({ technician, count: vv.count, avgScore: parseFloat((vv.scoreSum / vv.count).toFixed(1)) }))
    .sort((a, b) => b.count - a.count).slice(0, 12)

  return {
    scores,
    avgHealthScore: parseFloat(avgHealthScore.toFixed(1)),
    avgChurnRisk: parseFloat(avgChurnRisk.toFixed(1)),
    totalRevenueRisk,
    criticalCount,
    highRiskCount,
    withInstall,
    indicatorSummary: buildIndicatorSummary(config),
    cityBreakdown,
    technicianBreakdown,
  }
}
