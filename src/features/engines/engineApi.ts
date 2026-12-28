// Cliente dos endpoints paginados por engine (POST /api/engine/:key).
// O backend pontua a base COMPLETA materializada usando a config + limiares que
// mandamos (ficam no navegador, por-usuário) e devolve só a página + agregados.
import type { SegmentationFilters } from '@/utils/segmentation'
import type { HealthClassification } from '@/types'
import { apiFetch, ApiError } from '@/lib/apiClient'
import { pruneEngineConfig } from '@/lib/pruneConfig'

export { ApiError }

export interface EngineFetchParams extends Partial<SegmentationFilters> {
  config: unknown
  thresholds: unknown
  page?: number
  pageSize?: number
  name?: string
  contract?: string
  city?: string
  classification?: string
  /** Só no Suporte: recorte por equipe ('suporte' | 'cor'). */
  team?: string
  // Ordenação por qualquer campo do score (cabeçalhos clicáveis). Ausente →
  // padrão do servidor (healthScore asc, pior primeiro).
  sortKey?: string
  sortDir?: 'asc' | 'desc'
}

export interface EngineMeta {
  totals?: { clients: number; contracts: number; mrr: number } | null
  generatedAt?: string | null
  coverage?: 'full' | 'sample' | null
  clients?: number
}

// Agg/Score são tipados por cada tela (ex.: FinancialEngineData / FinancialEngineScore).
export interface EngineResponse<Agg, Score> {
  aggregates: Agg
  distribution: Record<HealthClassification, number>
  cities: string[]
  scores: Score[]
  total: number
  analyzed: number
  populationTotal: number
  /** Contratos da base no recorte dos filtros; null sem filtro. */
  filteredContracts?: number | null
  page: number
  pageSize: number
  meta: EngineMeta
}

export async function fetchEngine<Agg = unknown, Score = unknown>(
  key: string,
  params: EngineFetchParams,
): Promise<EngineResponse<Agg, Score>> {
  // Poda índices zerados do config — corpo menor por request (base completa).
  const payload = { ...params, config: pruneEngineConfig(params.config) }
  const res = await apiFetch(`/api/engine/${key}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  })
  let body: unknown = null
  try { body = await res.json() } catch { /* sem corpo */ }
  if (!res.ok) {
    const msg = (body as { error?: string })?.error
    if (res.status === 503) throw new ApiError(503, msg || 'Base ainda não materializada no backend.')
    throw new ApiError(res.status, msg || `Erro ${res.status} no servidor.`)
  }
  return body as EngineResponse<Agg, Score>
}

// Rótulo de cobertura a partir do meta do backend (equivalente ao coverageLabel
// do snapshot, mas com os dados que vêm da resposta).
export function coverageLabelFromMeta(meta: EngineMeta): string {
  // A unidade da plataforma é o CONTRATO. `totals.clients` conta pessoas e não
  // corresponde a nenhuma linha da tela — mostrá-lo aqui fazia a cobertura
  // parecer menor que a base realmente analisada.
  if (meta.coverage === 'full') return `base completa · ${(meta.totals?.contracts ?? 0).toLocaleString('pt-BR')} contratos`
  return `amostra de ${(meta.clients ?? 0).toLocaleString('pt-BR')} contratos`
}
