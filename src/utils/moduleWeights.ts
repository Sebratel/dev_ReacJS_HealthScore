// Pesos dos módulos na nota geral (sugestão da PMO, 24/12/2026).
// Vale para a nota de cada contrato e para o Health Global. Módulo ausente não
// conta nem como 0 nem como 100: o peso é redistribuído entre os presentes.

export const MODULE_KEYS = [
  'financial', 'support', 'commercial', 'installation', 'field', 'relationship', 'network', 'connection',
] as const

export type ModuleKey = (typeof MODULE_KEYS)[number]
export type ModuleWeights = Record<ModuleKey, number>

export const MODULE_LABELS: Record<ModuleKey, string> = {
  financial: 'Financeiro', support: 'Suporte', commercial: 'Comercial', installation: 'Instalação',
  field: 'Manutenção', relationship: 'Relacionamento', network: 'Rede', connection: 'Conexão',
}

/** Pesos propostos pela PMO, em %. Somam 100. Ainda em avaliação. */
export const DEFAULT_MODULE_WEIGHTS: ModuleWeights = {
  financial: 10, support: 15, commercial: 5, installation: 10, field: 10, relationship: 10, network: 15, connection: 25,
}

/** Todos iguais: reproduz a média simples anterior. */
export const EQUAL_MODULE_WEIGHTS: ModuleWeights = {
  financial: 12.5, support: 12.5, commercial: 12.5, installation: 12.5, field: 12.5, relationship: 12.5, network: 12.5, connection: 12.5,
}

export function sumWeights(w: ModuleWeights): number {
  return Number(MODULE_KEYS.reduce((a, k) => a + (Number(w[k]) || 0), 0).toFixed(6))
}

/** Devolve a mensagem de erro, ou null quando os pesos são válidos. */
export function validateWeights(w: unknown): string | null {
  if (!w || typeof w !== 'object') return 'Informe os pesos dos módulos.'
  const obj = w as Record<string, unknown>
  for (const k of MODULE_KEYS) {
    const v = obj[k]
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100) {
      return `Peso inválido em ${MODULE_LABELS[k]}: use um número de 0 a 100.`
    }
  }
  const total = sumWeights(obj as ModuleWeights)
  return Math.abs(total - 100) > 0.001 ? `A soma dos pesos precisa ser 100% (está em ${total}%).` : null
}

export function resolveWeights(w: unknown): ModuleWeights {
  return validateWeights(w) === null ? (w as ModuleWeights) : DEFAULT_MODULE_WEIGHTS
}

/**
 * Média ponderada das notas presentes, inteira. Se todos os módulos presentes
 * têm peso 0, cai na média simples (o contrato não pode ficar sem nota).
 */
export function weightedHealth(items: { key: string; score: number }[], weights: ModuleWeights): number {
  if (!items.length) return 0
  let soma = 0
  let pesos = 0
  for (const { key, score } of items) {
    const p = weights[key as ModuleKey] ?? 0
    soma += score * p
    pesos += p
  }
  const media = pesos > 0 ? soma / pesos : items.reduce((a, i) => a + i.score, 0) / items.length
  // toFixed antes de arredondar: evita 70,4999999 por erro de ponto flutuante.
  return Math.round(Number(media.toFixed(6)))
}
