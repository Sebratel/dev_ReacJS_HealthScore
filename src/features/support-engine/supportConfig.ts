import type { SupportEngineConfig, SupportIndicatorKey } from '@/types'

export const SUPPORT_INDICATOR_ORDER: SupportIndicatorKey[] = ['protocolCount']

// Média de acionamentos por mês (mesma exposição da Manutenção, na janela da RG-01: até 13 meses no fim do mês).
// Faixas e pontos da proposta original; a PMO valida os pontos.
export const SUPPORT_RANGES = [
  { key: '<=3', label: 'Até 3 por mês', max: 3, defaultPoints: 0 },
  { key: '4-8', label: 'Mais de 3 até 8 por mês', max: 8, defaultPoints: -20 },
  { key: '9-12', label: 'Mais de 8 até 12 por mês', max: 12, defaultPoints: -40 },
  { key: '13-15', label: 'Mais de 12 até 15 por mês', max: 15, defaultPoints: -60 },
  { key: '16+', label: 'Mais de 15 por mês', max: Infinity, defaultPoints: -100 },
]

export const DEFAULT_SUPPORT_CONFIG: SupportEngineConfig = {
  indicators: {
    protocolCount: {
      key: 'protocolCount', label: 'Acionamentos por mês', dynamic: false, mode: 'manual',
      description: 'Média mensal de protocolos técnicos (código MNT ou MDP) resolvidos por Suporte ou COR sem agenda de campo (e o reparo corporativo feito pelo time interno, tipos 119, 145, 146 e 167 fora das equipes de campo), na janela móvel (12 meses fechados mais o mês corrente): falha, configuração, senha, informação, inclusive ISA e os ainda em aberto. Atendimento com outro código conta no Relacionamento.',
      indices: SUPPORT_RANGES.map((r) => ({ key: r.key, label: r.label, points: r.defaultPoints })),
      query: 'Q_SUP_PROT (Configurações → Consultas, grupo Suporte)',
    },
  },
}

export function cloneDefaultSupportConfig(): SupportEngineConfig {
  const { protocolCount } = DEFAULT_SUPPORT_CONFIG.indicators
  return { indicators: { protocolCount: { ...protocolCount, indices: protocolCount.indices.map((i) => ({ ...i })) } } }
}
