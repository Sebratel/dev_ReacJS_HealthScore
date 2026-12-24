// ─── Filtros de segmentação (23/12/2026) ─────────────────────────────────
// Quatro recortes da base, iguais em todos os módulos. Fonte única: a mesma
// regra vale no servidor (antes de pontuar) e nas telas que filtram no
// navegador. Não alteram a nota de ninguém.
//
//   Faturamento (contrato): não faturado = Cortesia e Adequação de Condomínio.
//   Empresa (cliente): Sebratel Empresas = insígnia 1, 4, 5 ou 6.
//   Segmento (cliente, contratos não cancelados): Fibra = internet sem
//     telefonia; Telefonia = só telefonia; Ambos = internet e telefonia.
//   Tipo de Pessoa (titular): PF até 11 dígitos no documento, PJ acima.

export const CORP_INSIGNIAS = [1, 4, 5, 6]
export const PHONE_CONTRACT_TYPE_ID = 19

export type ClientSegment = 'fibra' | 'telefonia' | 'ambos'

export interface SegmentationFilters {
  billing: '' | 'faturado' | 'nao_faturado'
  company: '' | 'sebratel' | 'empresas'
  segment: '' | ClientSegment
  person: '' | 'pf' | 'pj'
}

export const EMPTY_SEGMENTATION: SegmentationFilters = { billing: '', company: '', segment: '', person: '' }

export const SEGMENTATION_OPTIONS: {
  key: keyof SegmentationFilters
  label: string
  options: { value: string; label: string }[]
}[] = [
  { key: 'billing', label: 'Faturamento', options: [{ value: 'faturado', label: 'Faturado' }, { value: 'nao_faturado', label: 'Não faturado' }] },
  { key: 'company', label: 'Empresa', options: [{ value: 'sebratel', label: 'Sebratel' }, { value: 'empresas', label: 'Sebratel Empresas' }] },
  { key: 'segment', label: 'Segmento', options: [{ value: 'fibra', label: 'Fibra' }, { value: 'telefonia', label: 'Telefonia' }, { value: 'ambos', label: 'Ambos' }] },
  { key: 'person', label: 'Pessoa', options: [{ value: 'pf', label: 'Pessoa Física (PF)' }, { value: 'pj', label: 'Pessoa Jurídica (PJ)' }] },
]

/** Atributos de um contrato usados pelos filtros. */
export interface Segmentable {
  notBilled?: boolean
  corp?: boolean
  clientSegment?: ClientSegment
  personType?: 'pf' | 'pj'
}

export const isCorpInsignia = (id: unknown): boolean => id != null && CORP_INSIGNIAS.includes(Number(id))

/** Classificação do cliente a partir dos contratos não cancelados. */
export function clientSegmentOf(hasInternet: boolean, hasPhone: boolean): ClientSegment | undefined {
  if (hasPhone) return hasInternet ? 'ambos' : 'telefonia'
  return hasInternet ? 'fibra' : undefined
}

/** Lê os filtros de um corpo/query de requisição, descartando valor desconhecido. */
export function parseSegmentation(src: Record<string, unknown> | null | undefined): SegmentationFilters {
  const out: Record<string, string> = { ...EMPTY_SEGMENTATION }
  for (const { key, options } of SEGMENTATION_OPTIONS) {
    const v = src?.[key]
    if (typeof v === 'string' && options.some((o) => o.value === v)) out[key] = v
  }
  return out as unknown as SegmentationFilters
}

export const hasSegmentation = (f: SegmentationFilters): boolean => !!(f.billing || f.company || f.segment || f.person)
export const segmentationKey = (f: SegmentationFilters): string => [f.billing, f.company, f.segment, f.person].join('|')

export function matchesSegmentation(c: Segmentable, f: SegmentationFilters): boolean {
  if (f.billing && (f.billing === 'nao_faturado') !== !!c.notBilled) return false
  if (f.company && (f.company === 'empresas') !== !!c.corp) return false
  if (f.segment && c.clientSegment !== f.segment) return false
  if (f.person && c.personType !== f.person) return false
  return true
}

export function applySegmentation<T extends Segmentable>(list: T[], f: SegmentationFilters): T[] {
  return hasSegmentation(f) ? list.filter((c) => matchesSegmentation(c, f)) : list
}

// Só os filtros preenchidos, para a query string.
export function segmentationParams(f: Partial<SegmentationFilters>, params = new URLSearchParams()): URLSearchParams {
  for (const [k, v] of Object.entries(f)) if (v) params.set(k, v)
  return params
}
