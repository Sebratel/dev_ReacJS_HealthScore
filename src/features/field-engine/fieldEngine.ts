import type {
  RealClient,
  FieldEngineScore, FieldEngineData, FieldScoreFactor,
  FieldEngineConfig, FieldIndicatorSummary, FieldIndicatorKey,
} from '@/types'
import {
  DEFAULT_FIELD_CONFIG, FIELD_INDICATOR_ORDER, bucketByMax,
  PROTOCOL_RANGES, SLA_OVERDUE_RANGES, AVG_SLA_RANGES, avgSlaHours,
} from './fieldConfig'
import { scoreToHealthClass } from '@/utils/health'
import { clientProtocolRate, clientExposureMonths, fmtRate } from './exposure'
import { scoreImprodutives, fmtImprodCodes, totalImprod } from '@/utils/improdutive'
import { effectiveSlaLate, effectiveAvgSla, scoreClientRequest, fmtClientRequest } from './clientRequest'
const clamp = (v: number, min = 0, max = 100) => Math.min(max, Math.max(min, Math.round(v)))

// ─── Score por cliente — 100% real + config ────────────────────
function scoreClient(c: RealClient, config: FieldEngineConfig) {
  const factors: FieldScoreFactor[] = []
  let v = 100
  const ind = config.indicators
  const byKey: Partial<Record<FieldIndicatorKey, number>> = {}

  // Faixas (1 índice por cliente)
  const range = (key: FieldIndicatorKey, bucketKey: string, prefix: string) => {
    const indicator = ind[key]
    if (!indicator || indicator.mode !== 'manual') return
    const idx = indicator.indices.find((i) => i.key === bucketKey)
    if (idx && idx.points) {
      factors.push({ label: `${prefix}: ${idx.label}`, points: idx.points, impact: idx.points >= 0 ? 'positive' : 'negative' })
      byKey[key] = (byKey[key] ?? 0) + idx.points
      v += idx.points
    }
  }
  // Dinâmicos (N índices por cliente — soma)
  const multi = (key: FieldIndicatorKey, values: string[], prefix: string) => {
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

  // M2: faixa pela taxa mensal (protocolos ÷ meses de exposição), não pela contagem.
  range('protocolCount', bucketByMax(clientProtocolRate(c), PROTOCOL_RANGES).key, 'Protocolos')
  // M6: Agendamentos fica só informativo (não pontua); a remarcação é medida
  // pelas improdutivas por falha da empresa ou chuva.
  {
    const indicator = ind.improdutive
    if (indicator && indicator.mode === 'manual') {
      const imp = scoreImprodutives(c.improdCodes, indicator.indices)
      for (const f of imp.factors) factors.push({ ...f, impact: f.points >= 0 ? 'positive' : 'negative' })
      if (imp.total) { byKey.improdutive = imp.total; v += imp.total }
    }
  }
  // M7: atraso de protocolo a pedido do cliente atendido no dia (ou remarcado
  // pelo cliente) não conta, e esses protocolos saem da Média de SLA.
  // Sem protocolo no escopo, SLA e Média de SLA ficam sem leitura e não pontuam.
  // Sem isso, o contrato cuja única visita foi improdutiva num protocolo
  // cancelado (M10) ganhava +5 de "nenhum atraso" e +5 de "média até 1 dia",
  // e a improdutiva da empresa (−10) se anulava.
  if (c.protocolCount > 0) {
    range('slaOverdue', bucketByMax(effectiveSlaLate(c), SLA_OVERDUE_RANGES).key, 'SLA atrasado')
    const avg = effectiveAvgSla(c)
    if (avg !== null) range('avgSla', bucketByMax(avgSlaHours(avg), AVG_SLA_RANGES).key, 'Média SLA')
  }
  {
    const indicator = ind.clientRequest
    if (indicator && indicator.mode === 'manual') {
      const cr = scoreClientRequest(c.clientReq, indicator.indices)
      for (const f of cr.factors) factors.push({ ...f, impact: f.points >= 0 ? 'positive' : 'negative' })
      if (cr.total) { byKey.clientRequest = cr.total; v += cr.total }
    }
  }
  // Reagendamentos sem improdutiva (PMO, 26/12/2026): pontos por protocolo.
  {
    const indicator = ind.reschedule
    const n = c.reagProtocols ?? 0
    if (indicator && indicator.mode === 'manual' && n > 0) {
      const per = indicator.indices.find((i) => i.key === 'protocolo')?.points ?? 0
      if (per) {
        factors.push({ label: `Reagendamentos sem improdutiva: ${n} protocolo${n > 1 ? 's' : ''} × ${per}`, points: per * n, impact: per > 0 ? 'positive' : 'negative' })
        byKey.reschedule = per * n
        v += per * n
      }
    }
  }
  // Preventivo executado (PMO, 26/12/2026): pontos por mês com preventivo.
  {
    const indicator = ind.preventive
    const months = c.preventiveMonths ?? 0
    if (indicator && indicator.mode === 'manual' && months > 0) {
      const per = indicator.indices.find((i) => i.key === 'mes')?.points ?? 0
      const pts = per * months
      if (pts) {
        factors.push({ label: `Preventivos: ${months} ${months === 1 ? 'mês' : 'meses'} × ${per > 0 ? '+' : ''}${per}`, points: pts, impact: pts >= 0 ? 'positive' : 'negative' })
        byKey.preventive = pts
        v += pts
      }
    }
  }
  multi('reasons', c.reasons, 'Motivo')
  multi('technician', c.technicians, 'Técnico')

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

export function buildEngineScores(clients: RealClient[], config: FieldEngineConfig): FieldEngineScore[] {
  const labelOf = (k: FieldIndicatorKey) => config.indicators[k]?.label ?? k
  return clients.map((c) => {
    const s = scoreClient(c, config)
    const realValue: Record<FieldIndicatorKey, string> = {
      protocolCount: `${c.protocolCount} em ${clientExposureMonths(c).toFixed(1).replace('.', ',')} meses · ${fmtRate(clientProtocolRate(c))}`,
      reasons: c.reasons.length ? c.reasons.join(', ') : '—',
      scheduleCount: `${c.scheduleCount} (informativo)`,
      improdutive: fmtImprodCodes(c.improdCodes),
      slaOverdue: c.clientReq?.atrasosPerdoados
        ? `${effectiveSlaLate(c)} (+${c.clientReq.atrasosPerdoados} a pedido do cliente, não contam)`
        : `${c.slaLateCount}`,
      avgSla: (() => {
        if (c.protocolCount === 0) return '— (sem protocolo no período)'
        const a = effectiveAvgSla(c)
        if (a !== null) return `${Math.round(avgSlaHours(a))} h`
        return c.clientReq ? '— (só protocolos a pedido do cliente)' : '— (só protocolos em aberto)'
      })(),
      clientRequest: fmtClientRequest(c.clientReq),
      reschedule: c.reagProtocols ? `${c.reagProtocols} protocolo${c.reagProtocols > 1 ? 's' : ''} com mais reagendamentos que improdutivas` : '—',
      preventive: c.preventiveMonths ? `${c.preventiveMonths} ${c.preventiveMonths === 1 ? 'mês' : 'meses'} com preventivo executado` : '—',
      technician: c.technicians.length ? c.technicians.join(', ') : '—',
    }
    const indicators = FIELD_INDICATOR_ORDER.filter((k) => config.indicators[k]).map((key) => ({
      key, label: labelOf(key), value: realValue[key], points: s.byKey[key] ?? 0,
    }))
    return {
      customerId: c.clientId,
      customerName: c.name,
      contractNumber: c.contractNumber,
      city: c.city,
      plan: c.plan,
      monthlyValue: c.monthlyValue,
      protocolCount: c.protocolCount,
      scheduleCount: c.scheduleCount,
      improdCount: totalImprod(c.improdCodes),
      slaLateCount: effectiveSlaLate(c),
      avgSlaDays: effectiveAvgSla(c) ?? 0,
      reasons: c.reasons,
      technicians: c.technicians,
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

function buildIndicatorSummary(config: FieldEngineConfig): FieldIndicatorSummary[] {
  return FIELD_INDICATOR_ORDER.filter((key) => config.indicators[key]).map((key) => {
    const ind = config.indicators[key]
    return { key, label: ind.label, mode: ind.mode, totalIndices: ind.indices.length, configuredCount: ind.indices.filter((i) => i.points !== 0).length }
  })
}

export function buildFieldEngineData(
  clients: RealClient[],
  config: FieldEngineConfig = DEFAULT_FIELD_CONFIG,
): FieldEngineData {
  const scores = buildEngineScores(clients, config)
  const n = Math.max(1, scores.length)

  const avgHealthScore = scores.reduce((a, s) => a + s.healthScore, 0) / n
  const avgChurnRisk = scores.reduce((a, s) => a + s.churnRisk, 0) / n
  const totalRevenueRisk = scores.reduce((a, s) => a + s.revenueRisk, 0)
  const criticalCount = scores.filter((s) => s.classification === 'critical').length
  const highRiskCount = scores.filter((s) => s.classification === 'high_risk').length
  const withProtocols = scores.filter((s) => s.protocolCount > 0).length

  const cityMap = new Map<string, { scoreSum: number; riskSum: number; count: number }>()
  scores.forEach((s) => {
    const e = cityMap.get(s.city) ?? { scoreSum: 0, riskSum: 0, count: 0 }
    e.scoreSum += s.healthScore; e.riskSum += s.churnRisk; e.count++
    cityMap.set(s.city, e)
  })
  const cityBreakdown = Array.from(cityMap.entries())
    .map(([city, vv]) => ({ city, avgScore: parseFloat((vv.scoreSum / vv.count).toFixed(1)), avgRisk: parseFloat((vv.riskSum / vv.count).toFixed(1)), count: vv.count }))
    .sort((a, b) => b.count - a.count).slice(0, 12)

  // distribuição por motivo / técnico (cada cliente conta para cada item distinto)
  const aggMulti = (pick: (s: FieldEngineScore) => string[]) => {
    const m = new Map<string, { scoreSum: number; count: number }>()
    scores.forEach((s) => {
      for (const val of pick(s)) {
        const e = m.get(val) ?? { scoreSum: 0, count: 0 }
        e.scoreSum += s.healthScore; e.count++
        m.set(val, e)
      }
    })
    return m
  }
  const reasonBreakdown = Array.from(aggMulti((s) => s.reasons).entries())
    .map(([reason, vv]) => ({ reason, count: vv.count, avgScore: parseFloat((vv.scoreSum / vv.count).toFixed(1)) }))
    .sort((a, b) => b.count - a.count).slice(0, 12)
  const technicianBreakdown = Array.from(aggMulti((s) => s.technicians).entries())
    .map(([technician, vv]) => ({ technician, count: vv.count, avgScore: parseFloat((vv.scoreSum / vv.count).toFixed(1)) }))
    .sort((a, b) => b.count - a.count).slice(0, 12)

  return {
    scores,
    avgHealthScore: parseFloat(avgHealthScore.toFixed(1)),
    avgChurnRisk: parseFloat(avgChurnRisk.toFixed(1)),
    totalRevenueRisk,
    criticalCount,
    highRiskCount,
    withProtocols,
    indicatorSummary: buildIndicatorSummary(config),
    cityBreakdown,
    reasonBreakdown,
    technicianBreakdown,
  }
}
