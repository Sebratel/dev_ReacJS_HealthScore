// ─────────────────────────────────────────────────────────────────────────
// MOTOR DE PONTUAÇÃO SUGERIDA (lift) — agrega TODOS os indicadores das 7
// engines e, para cada índice/faixa, compara a prevalência entre a base ATIVA
// e a coorte de CANCELADOS:
//
//     lift = prevalência(cancelados) / prevalência(ativos)
//
//   lift > 1 → atributo mais comum em quem cancelou → sinal de RISCO (pontos −)
//   lift < 1 → atributo mais comum em quem ficou    → PROTETOR   (pontos +)
//
// A pontuação sugerida é uma função do lift, limitada a uma faixa sensata.
// Cada sugestão carrega os números crus (contagens e %) para a tela explicar
// "como cheguei nisso".
// ─────────────────────────────────────────────────────────────────────────
import { differenceInMonths, differenceInYears } from 'date-fns'
import type { RealClient } from '@/types'
import {
  CONTRACT_AGE_RANGES, PERSON_AGE_RANGES, SELLER_TENURE_RANGES,
  contractAgeBucket, personAgeBucket, sellerTenureBucket, genderLabel, hoodKey, contractTypeKey,
  DEFAULT_COMMERCIAL_CONFIG, SALE_CHANNELS, PERSON_TYPES, MIN_AREA_CLIENTS, titularOf,
} from '@/features/commercial-engine/commercialConfig'
import { formatCurrency } from '@/utils/cn'
import { DEFAULT_FINANCIAL_CONFIG, LATE_RANGES } from '@/features/financial-engine/financialConfig'
import {
  bucketByMax, MASSIVE_EVENT_RULES, massiveEventKey, OFFLINE_RANGES, OVERAGE_RANGES,
} from '@/features/network-engine/networkConfig'
import {
  DEFAULT_CONNECTION_CONFIG, ONU_INDICATOR_KEYS, ONU_STATUS_OF, LINK_INDICATOR_KEYS,
  ONU_DAY_INDICATOR_KEYS, ONU_DAY_RANGES, onuDayKeyOf,
} from '@/features/connection-engine/connectionConfig'
// A classificacao em faixas vem da PROPRIA engine de Conexao. Duplicar os
// cortes aqui faria a sugestao e a pontuacao discordarem em silencio assim que
// um deles fosse ajustado.
import { linkKeysOf } from '@/features/connection-engine/connectionEngine'
import {
  PROTOCOL_RANGES as FIELD_PROTOCOL_RANGES,
  SLA_OVERDUE_RANGES as FIELD_SLA_OVERDUE_RANGES, AVG_SLA_RANGES as FIELD_AVG_SLA_RANGES,
  PREVENT_INDICES, avgSlaHours, RESCHEDULE_INDICES,
} from '@/features/field-engine/fieldConfig'
import { clientProtocolRate } from '@/features/field-engine/exposure'
import { improdIndices } from '@/utils/improdutive'
import { effectiveSlaLate, effectiveAvgSla, CLIENT_REQ_INDICES } from '@/features/field-engine/clientRequest'
import {
  SCHEDULE_RANGES as INSTALL_SCHEDULE_RANGES,
  SALE_TO_REGISTER_RANGES, BKO_TIME_RANGES, DELIVERY_TIME_RANGES,
  slaBucketKey as installSlaKey, slaOverdueIndices as installSlaIndices,
} from '@/features/installation-engine/installationConfig'
import {
  PROTOCOL_RANGES as REL_PROTOCOL_RANGES, RECURRENCE_RANGES, CANCEL_RANGES,
  SLA_SATISFACTION_RANGES,
} from '@/features/relationship-engine/relationshipConfig'

// ─── Tipos ─────────────────────────────────────────────────────
export type SuggestionEngineKey =
  | 'financial' | 'commercial' | 'connection' | 'network'
  | 'field' | 'installation' | 'relationship'

// Listas dinâmicas (categorias reais vindas do snapshot do ETL).
export interface DynamicLists {
  paymentForms: { key: string; label: string }[]
  sellers: { key: string; label: string }[]
  plans: { key: string; label: string }[]
  planValues: { key: string; label: string }[]
  cities: { key: string; label: string }[]
  neighborhoods: { key: string; label: string }[]
  clientGenders: { key: string; label: string }[]
  sellerGenders: { key: string; label: string }[]
  models: { key: string; label: string }[]
  reasons: { key: string; label: string }[]
  fieldTechnicians: { key: string; label: string }[]
  installTechnicians: { key: string; label: string }[]
  relTypes: { key: string; label: string }[]
  attendants: { key: string; label: string }[]
  // Infra de rede (site/concentrador/…) — índices dinâmicos.
  netSites: { key: string; label: string }[]
  netConcentrators: { key: string; label: string }[]
  netAccessPoints: { key: string; label: string }[]
  netSplitters: { key: string; label: string }[]
  netSlots: { key: string; label: string }[]
  netPons: { key: string; label: string }[]
}

export interface IndexSuggestion {
  indexKey: string
  label: string
  activeCount: number
  activeRate: number      // 0..1 (sobre a população relevante ativa)
  cancelledCount: number
  cancelledRate: number   // 0..1
  lift: number | null     // null = amostra insuficiente
  suggestedPoints: number | null
  enough: boolean
}

export interface IndicatorSuggestion {
  engineKey: SuggestionEngineKey
  engineLabel: string
  indicatorKey: string
  indicatorLabel: string
  description: string
  presence: boolean       // true → pontua o indicador inteiro (sem índices)
  multi: boolean          // cliente pode bater em vários índices
  activeRelevant: number  // tamanho da população relevante (ativos)
  cancelledRelevant: number
  indices: IndexSuggestion[]
}

export interface EngineGroup {
  engineKey: SuggestionEngineKey
  engineLabel: string
  indicators: IndicatorSuggestion[]
}

// ─── Helpers de data ───────────────────────────────────────────
function monthsSince(dateStr: string | null): number {
  if (!dateStr) return -1
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return -1
  return Math.max(0, differenceInMonths(new Date(), d))
}
function ageYears(dateStr: string | null): number {
  if (!dateStr) return -1
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return -1
  return Math.max(0, differenceInYears(new Date(), d))
}

const rangeIndices = (rs: { key: string; label: string }[]) => rs.map((r) => ({ key: r.key, label: r.label }))
const PRESENCE_INDEX = [{ key: 'present', label: 'Quando presente no contrato' }]

// ─── Descritor de indicador ────────────────────────────────────
interface Descriptor {
  engineKey: SuggestionEngineKey
  engineLabel: string
  indicatorKey: string
  indicatorLabel: string
  description: string
  presence: boolean
  multi: boolean
  // Depende do sinal de ONU (AutoISP): só entra quando AMBOS os coortes têm
  // algum evento — evita lift espúrio enquanto o ETL não materializa o dado.
  requiresOnu?: boolean
  // Mínimo de clientes ativos distintos (titulares) no índice para sugerir
  // nota. Cidade e Bairro: MIN_AREA_CLIENTS (D6-3, 25/12/2026) — abaixo disso
  // o índice não é avaliado, nem na nota nem aqui.
  minActiveClients?: number
  relevant: (c: RealClient) => boolean
  classify: (c: RealClient) => string[]
  indicesOf: (lists: DynamicLists) => { key: string; label: string }[]
}

// Cliente tem algum evento de status de ONU materializado?
const hasOnuSignal = (c: RealClient) =>
  !!c.onuStatusCounts && Object.values(c.onuStatusCounts).some((n) => n > 0)

const ALL = () => true
const bk = (v: number, rs: any[]) => bucketByMax(v, rs).key

// ─── Registro completo dos indicadores (espelha as 7 engines) ──
export const DESCRIPTORS: Descriptor[] = [
  // ── Financeiro ── (FIN-01, 26/12/2026: faixas da janela de 12 meses até a carga;
  // no cancelado, os 12 meses antes do mês do cancelamento — mesma régua)
  {
    engineKey: 'financial', engineLabel: 'Financeiro', indicatorKey: 'overdueBills',
    indicatorLabel: 'Faturas Atrasadas',
    description: 'Pior atraso em 12 meses até a carga (fatura paga ou em aberto).',
    presence: false, multi: false,
    relevant: (c) => (c.finInvoices ?? 0) > 0,
    classify: (c) => (c.finWorstLateKey ? [c.finWorstLateKey] : []),
    indicesOf: () => rangeIndices(LATE_RANGES),
  },
  {
    engineKey: 'financial', engineLabel: 'Financeiro', indicatorKey: 'trustReleases',
    indicatorLabel: 'Liberações por Confiança',
    description: 'Desbloqueio por confiança em 12 meses fechados, uma vez por fatura.',
    presence: false, multi: false, relevant: (c) => !!c.finTrustKey,
    classify: (c) => (c.finTrustKey ? [c.finTrustKey] : []),
    indicesOf: () => DEFAULT_FINANCIAL_CONFIG.indicators.trustReleases.indices!.map((i) => ({ key: i.key, label: i.label })),
  },
  {
    engineKey: 'financial', engineLabel: 'Financeiro', indicatorKey: 'renegotiations',
    indicatorLabel: 'Renegociações',
    description: 'Faturas renegociadas em 12 meses fechados.',
    presence: false, multi: false, relevant: (c) => !!c.finRenegKey,
    classify: (c) => (c.finRenegKey ? [c.finRenegKey] : []),
    indicesOf: () => DEFAULT_FINANCIAL_CONFIG.indicators.renegotiations.indices!.map((i) => ({ key: i.key, label: i.label })),
  },
  {
    engineKey: 'financial', engineLabel: 'Financeiro', indicatorKey: 'onTimePayments',
    indicatorLabel: 'Faturas em dia',
    description: 'Sem nenhum atraso em 12 meses: paga antes ou no dia do vencimento.',
    presence: false, multi: false,
    relevant: (c) => (c.finInvoices ?? 0) > 0,
    classify: (c) => (c.finOnTimeKey ? [c.finOnTimeKey] : []),
    indicesOf: () => DEFAULT_FINANCIAL_CONFIG.indicators.onTimePayments.indices!.map((i) => ({ key: i.key, label: i.label })),
  },
  {
    engineKey: 'financial', engineLabel: 'Financeiro', indicatorKey: 'paymentMethod',
    indicatorLabel: 'Forma de Pagamento',
    description: 'Forma de pagamento do contrato.',
    presence: false, multi: false,
    relevant: (c) => !!c.paymentForm && c.paymentForm !== 'Não informado',
    classify: (c) => (c.paymentForm ? [c.paymentForm] : []),
    indicesOf: (l) => l.paymentForms,
  },

  // ── Comercial ──
  {
    engineKey: 'commercial', engineLabel: 'Comercial', indicatorKey: 'seller',
    indicatorLabel: 'Vendedor', description: 'Vendedor responsável pelo contrato.',
    presence: false, multi: false, relevant: (c) => !!c.seller,
    classify: (c) => (c.seller ? [c.seller] : []), indicesOf: (l) => l.sellers,
  },
  {
    engineKey: 'commercial', engineLabel: 'Comercial', indicatorKey: 'plan',
    indicatorLabel: 'Plano', description: 'Plano contratado.',
    presence: false, multi: false, relevant: (c) => !!c.plan,
    classify: (c) => (c.plan ? [c.plan] : []), indicesOf: (l) => l.plans,
  },
  {
    engineKey: 'commercial', engineLabel: 'Comercial', indicatorKey: 'planValue',
    indicatorLabel: 'Valor do Plano', description: 'Valor mensal do plano.',
    presence: false, multi: false, relevant: (c) => c.monthlyValue > 0,
    classify: (c) => [String(c.monthlyValue)], indicesOf: (l) => l.planValues,
  },
  {
    engineKey: 'commercial', engineLabel: 'Comercial', indicatorKey: 'contractAge',
    indicatorLabel: 'Tempo de Contrato', description: 'Mês de vida do contrato (meses completos desde a criação), até 36 meses ou mais.',
    presence: false, multi: false, relevant: (c) => monthsSince(c.contractDate) >= 0,
    classify: (c) => [contractAgeBucket(monthsSince(c.contractDate)).key],
    indicesOf: () => rangeIndices(CONTRACT_AGE_RANGES),
  },
  {
    engineKey: 'commercial', engineLabel: 'Comercial', indicatorKey: 'city',
    indicatorLabel: 'Cidade', description: `Cidade do contrato. Só com ${MIN_AREA_CLIENTS} clientes ativos ou mais (D6-3).`,
    presence: false, multi: false, minActiveClients: MIN_AREA_CLIENTS, relevant: (c) => !!c.city,
    classify: (c) => (c.city ? [c.city] : []), indicesOf: (l) => l.cities,
  },
  {
    engineKey: 'commercial', engineLabel: 'Comercial', indicatorKey: 'neighborhood',
    indicatorLabel: 'Bairro', description: `Bairro do contrato, por cidade. Só com ${MIN_AREA_CLIENTS} clientes ativos ou mais (D6-3).`,
    presence: false, multi: false, minActiveClients: MIN_AREA_CLIENTS, relevant: (c) => !!c.neighborhood,
    classify: (c) => (c.neighborhood ? [hoodKey(c.city, c.neighborhood)] : []), indicesOf: (l) => l.neighborhoods,
  },
  {
    engineKey: 'commercial', engineLabel: 'Comercial', indicatorKey: 'clientAge',
    indicatorLabel: 'Idade do Cliente', description: 'Faixa etária do cliente.',
    presence: false, multi: false, relevant: (c) => ageYears(c.clientBirth) >= 0,
    classify: (c) => [personAgeBucket(ageYears(c.clientBirth)).key],
    indicesOf: () => rangeIndices(PERSON_AGE_RANGES),
  },
  {
    engineKey: 'commercial', engineLabel: 'Comercial', indicatorKey: 'sellerAge',
    indicatorLabel: 'Idade do Vendedor', description: 'Faixa etária do vendedor.',
    presence: false, multi: false, relevant: (c) => ageYears(c.sellerBirth) >= 0,
    classify: (c) => [personAgeBucket(ageYears(c.sellerBirth)).key],
    indicesOf: () => rangeIndices(PERSON_AGE_RANGES),
  },
  {
    engineKey: 'commercial', engineLabel: 'Comercial', indicatorKey: 'clientGender',
    indicatorLabel: 'Gênero do Cliente', description: 'Gênero do cliente.',
    presence: false, multi: false, relevant: (c) => !!c.clientGender,
    classify: (c) => (c.clientGender ? [c.clientGender] : []), indicesOf: (l) => l.clientGenders,
  },
  {
    engineKey: 'commercial', engineLabel: 'Comercial', indicatorKey: 'sellerGender',
    indicatorLabel: 'Gênero do Vendedor', description: 'Gênero do vendedor.',
    presence: false, multi: false, relevant: (c) => !!c.sellerGender,
    classify: (c) => (c.sellerGender ? [c.sellerGender] : []), indicesOf: (l) => l.sellerGenders,
  },
  {
    engineKey: 'commercial', engineLabel: 'Comercial', indicatorKey: 'sellerTenure',
    indicatorLabel: 'Tempo de Casa do Vendedor', description: 'Tempo de casa do vendedor.',
    presence: false, multi: false, relevant: (c) => monthsSince(c.sellerAdmitted) >= 0,
    classify: (c) => [sellerTenureBucket(monthsSince(c.sellerAdmitted)).key],
    indicesOf: () => rangeIndices(SELLER_TENURE_RANGES),
  },
  {
    engineKey: 'commercial', engineLabel: 'Comercial', indicatorKey: 'contractType',
    indicatorLabel: 'Tipo de Contrato', description: 'Cortesia (não faturado) × pagante (C3).',
    presence: false, multi: false, relevant: () => true,
    classify: (c) => [contractTypeKey(c)],
    indicesOf: () => DEFAULT_COMMERCIAL_CONFIG.indicators.contractType.indices.map((i) => ({ key: i.key, label: i.label })),
  },
  {
    engineKey: 'commercial', engineLabel: 'Comercial', indicatorKey: 'saleChannel',
    indicatorLabel: 'Canal de Venda', description: 'Setor do vendedor no CRM: externo, interno, corporativo ou sem canal (C6).',
    presence: false, multi: false, relevant: (c) => !!c.saleChannel,
    classify: (c) => (c.saleChannel ? [c.saleChannel] : []),
    indicesOf: () => SALE_CHANNELS.map((x) => ({ key: x.key, label: x.label })),
  },
  {
    engineKey: 'commercial', engineLabel: 'Comercial', indicatorKey: 'personType',
    indicatorLabel: 'Tipo de Pessoa', description: 'Pessoa física × jurídica (C4).',
    presence: false, multi: false, relevant: (c) => !!c.personType,
    classify: (c) => (c.personType ? [c.personType] : []),
    indicesOf: () => PERSON_TYPES.map((x) => ({ key: x.key, label: x.label })),
  },

  // ── Conexão ──
  {
    engineKey: 'connection', engineLabel: 'Conexão', indicatorKey: 'equipment',
    indicatorLabel: 'Equipamento (modelo)', description: 'Modelo de equipamento alocado no contrato.',
    presence: false, multi: true, relevant: (c) => c.equipment.length > 0,
    classify: (c) => c.equipment, indicesOf: (l) => l.models,
  },
  // Qualidade do enlace (foto atual, AutoISP): potência óptica, porta LAN,
  // geração do Wi-Fi, RSSI, status da ONU, distância, temperaturas, memória do
  // CPE. Derivado de LINK_INDICATOR_KEYS para que indicador novo no painel de
  // Conexão apareça aqui sozinho — antes a lista era fixa e os nove ficaram de
  // fora das sugestões sem ninguém perceber.
  ...LINK_INDICATOR_KEYS.map((key): Descriptor => {
    const def = DEFAULT_CONNECTION_CONFIG.indicators[key]
    return {
      engineKey: 'connection', engineLabel: 'Conexão', indicatorKey: key,
      indicatorLabel: def.label, description: def.description,
      presence: false, multi: false,
      // Só entra quem tem leitura: sem isso, "sem sinal" viraria uma categoria
      // e o lift mediria cobertura do AutoISP, não saúde do cliente.
      relevant: (c) => !!linkKeysOf(c)[key],
      classify: (c) => {
        const k = linkKeysOf(c)[key]
        return k ? [k] : []
      },
      indicesOf: () => (def.indices ?? []).map((i) => ({ key: i.key, label: i.label })),
    }
  }),

  // Quedas de PPPoE — os quatro status negativos por faixa de dias com evento
  // em 90 dias (c.onuDays90; no cancelado, os 90 dias antes do cancelamento).
  // Só entra quem tem a janela coberta pelo AutoISP — senão o lift mediria a
  // cobertura do banco, não as quedas.
  ...ONU_DAY_INDICATOR_KEYS.map((key): Descriptor => {
    const def = DEFAULT_CONNECTION_CONFIG.indicators[key]
    const status = ONU_STATUS_OF[key]
    return {
      engineKey: 'connection', engineLabel: 'Conexão', indicatorKey: key,
      indicatorLabel: def.label, description: def.description,
      presence: false, multi: false, requiresOnu: true,
      relevant: (c) => !!c.onuDays90,
      classify: (c) => (c.onuDays90 ? [onuDayKeyOf(c.onuDays90[status] ?? 0)] : []),
      indicesOf: () => ONU_DAY_RANGES.map((r) => ({ key: r.key, label: r.label })),
    }
  }),

  // OK e Retorno de conexão — presença no período (0 ponto). Denominador =
  // clientes com algum evento de ONU materializado (base monitorada).
  ...ONU_INDICATOR_KEYS.filter((k) => !ONU_DAY_INDICATOR_KEYS.includes(k)).map((key): Descriptor => {
    const def = DEFAULT_CONNECTION_CONFIG.indicators[key]
    const status = ONU_STATUS_OF[key]
    return {
      engineKey: 'connection', engineLabel: 'Conexão', indicatorKey: key,
      indicatorLabel: def.label, description: def.description,
      presence: true, multi: false, requiresOnu: true,
      relevant: hasOnuSignal,
      classify: (c) => ((c.onuStatusCounts?.[status] ?? 0) > 0 ? ['present'] : []),
      indicesOf: () => PRESENCE_INDEX,
    }
  }),

  // ── Rede ──
  {
    engineKey: 'network', engineLabel: 'Rede', indicatorKey: 'massiveCount',
    indicatorLabel: 'Eventos de Massiva',
    description: 'Massivas no splitter nos 12 meses até a carga (ativo) ou até o cancelamento; linha da tabela de eventos (eventual × recorrente) em que o contrato cai.',
    // Entra quem tem splitter identificado, inclusive sem massiva ("Nenhuma"),
    // para comparar quem teve massiva com quem não teve. Cancelado só com a
    // janela coberta pelo histórico (netMassiveCovered, ver networkJoin.mjs).
    presence: false, multi: false, relevant: (c) => (!!c.netSplitterCode || c.netMassiveCount > 0) && c.netMassiveCovered !== false,
    classify: (c) => [massiveEventKey(c.netMassiveMonths)], indicesOf: () => rangeIndices(MASSIVE_EVENT_RULES),
  },
  {
    engineKey: 'network', engineLabel: 'Rede', indicatorKey: 'avgOffline',
    indicatorLabel: 'SLA Médio (offline)', description: 'Tempo médio fora do ar das massivas dos 12 meses.',
    presence: false, multi: false, relevant: (c) => c.netMassiveCount > 0 && c.netMassiveCovered !== false,
    classify: (c) => [bk(c.netAvgOfflineMin, OFFLINE_RANGES)], indicesOf: () => rangeIndices(OFFLINE_RANGES),
  },
  {
    engineKey: 'network', engineLabel: 'Rede', indicatorKey: 'slaOverage',
    indicatorLabel: 'Atraso de SLA', description: 'Atraso médio das massivas dos 12 meses além do previsto.',
    presence: false, multi: false, relevant: (c) => c.netMassiveCount > 0 && c.netMassiveCovered !== false,
    classify: (c) => [bk(c.netAvgOverageMin, OVERAGE_RANGES)], indicesOf: () => rangeIndices(OVERAGE_RANGES),
  },
  // Infraestrutura (categóricos dinâmicos) — relevante quando há infra do cliente.
  {
    engineKey: 'network', engineLabel: 'Rede', indicatorKey: 'site',
    indicatorLabel: 'Site / POP', description: 'Site (POP) que atende o contrato.',
    presence: false, multi: false, relevant: (c) => !!c.netSite,
    classify: (c) => (c.netSite ? [c.netSite] : []), indicesOf: (l) => l.netSites,
  },
  {
    engineKey: 'network', engineLabel: 'Rede', indicatorKey: 'concentrator',
    indicatorLabel: 'Concentrador (OLT)', description: 'Concentrador/OLT do contrato.',
    presence: false, multi: false, relevant: (c) => !!c.netConcentrator,
    classify: (c) => (c.netConcentrator ? [c.netConcentrator] : []), indicesOf: (l) => l.netConcentrators,
  },
  {
    engineKey: 'network', engineLabel: 'Rede', indicatorKey: 'accessPoint',
    indicatorLabel: 'Ponto de Acesso', description: 'Ponto de acesso (AP) do contrato.',
    presence: false, multi: false, relevant: (c) => !!c.netAccessPoint,
    classify: (c) => (c.netAccessPoint ? [c.netAccessPoint] : []), indicesOf: (l) => l.netAccessPoints,
  },
  {
    engineKey: 'network', engineLabel: 'Rede', indicatorKey: 'splitter',
    indicatorLabel: 'Splitter', description: 'Splitter que atende o contrato.',
    presence: false, multi: false, relevant: (c) => !!c.netSplitter,
    classify: (c) => (c.netSplitter ? [c.netSplitter] : []), indicesOf: (l) => l.netSplitters,
  },
  {
    engineKey: 'network', engineLabel: 'Rede', indicatorKey: 'slot',
    indicatorLabel: 'Slot (OLT)', description: 'Slot da OLT do contrato.',
    presence: false, multi: false, relevant: (c) => !!c.netSlot,
    classify: (c) => (c.netSlot ? [c.netSlot] : []), indicesOf: (l) => l.netSlots,
  },
  {
    engineKey: 'network', engineLabel: 'Rede', indicatorKey: 'pon',
    indicatorLabel: 'Porta PON', description: 'Porta PON do contrato.',
    presence: false, multi: false, relevant: (c) => !!c.netPon,
    classify: (c) => (c.netPon ? [c.netPon] : []), indicesOf: (l) => l.netPons,
  },

  // ── Campo (manutenção) ──
  {
    engineKey: 'field', engineLabel: 'Manutenção', indicatorKey: 'protocolCount',
    indicatorLabel: 'Protocolos por mês', description: 'Faixa de protocolos de manutenção por mês de exposição (M2).',
    presence: false, multi: false, relevant: (c) => c.protocolCount > 0,
    classify: (c) => [bk(clientProtocolRate(c), FIELD_PROTOCOL_RANGES)], indicesOf: () => rangeIndices(FIELD_PROTOCOL_RANGES),
  },
  {
    engineKey: 'field', engineLabel: 'Manutenção', indicatorKey: 'reasons',
    indicatorLabel: 'Motivos', description: 'Motivo de abertura do protocolo (cliente soma cada motivo distinto).',
    presence: false, multi: true, relevant: (c) => c.protocolCount > 0,
    classify: (c) => c.reasons, indicesOf: (l) => l.reasons,
  },
  {
    engineKey: 'field', engineLabel: 'Manutenção', indicatorKey: 'improdutive',
    indicatorLabel: 'Improdutivas', description: 'Visita improdutiva por código de motivo (empresa −, cliente +).',
    presence: false, multi: true, relevant: (c) => c.protocolCount > 0,
    classify: (c) => Object.keys(c.improdCodes ?? {}), indicesOf: () => improdIndices(),
  },
  {
    engineKey: 'field', engineLabel: 'Manutenção', indicatorKey: 'clientRequest',
    indicatorLabel: 'Agendamento a pedido do cliente', description: 'Pedido do cliente atendido no dia × não atendido (M7).',
    presence: false, multi: true, relevant: (c) => c.protocolCount > 0,
    classify: (c) => [...(c.clientReq?.ok ? ['atendido'] : []), ...(c.clientReq?.falha ? ['falha'] : [])],
    indicesOf: () => CLIENT_REQ_INDICES.map((i) => ({ ...i })),
  },
  {
    engineKey: 'field', engineLabel: 'Manutenção', indicatorKey: 'reschedule',
    indicatorLabel: 'Reagendamentos sem improdutiva', description: 'Protocolo com mais reagendamentos do que improdutivas.',
    presence: false, multi: false, relevant: (c) => c.protocolCount > 0,
    classify: (c) => ((c.reagProtocols ?? 0) > 0 ? ['protocolo'] : []), indicesOf: () => RESCHEDULE_INDICES.map((i) => ({ ...i })),
  },
  {
    engineKey: 'field', engineLabel: 'Manutenção', indicatorKey: 'preventive',
    indicatorLabel: 'Preventivos', description: 'Teve preventivo executado na janela (a favor; pontos por mês).',
    presence: false, multi: false, relevant: (c) => c.protocolCount > 0 || (c.preventiveMonths ?? 0) > 0,
    classify: (c) => ((c.preventiveMonths ?? 0) > 0 ? ['mes'] : []), indicesOf: () => PREVENT_INDICES.map((i) => ({ ...i })),
  },
  {
    engineKey: 'field', engineLabel: 'Manutenção', indicatorKey: 'slaOverdue',
    indicatorLabel: 'SLAs Atrasados', description: 'Protocolos fora do prazo.',
    presence: false, multi: false, relevant: (c) => c.protocolCount > 0,
    classify: (c) => [bk(effectiveSlaLate(c), FIELD_SLA_OVERDUE_RANGES)], indicesOf: () => rangeIndices(FIELD_SLA_OVERDUE_RANGES),
  },
  {
    engineKey: 'field', engineLabel: 'Manutenção', indicatorKey: 'avgSla',
    indicatorLabel: 'Média de SLA', description: 'Tempo médio de conclusão (horas), sem os protocolos a pedido do cliente.',
    presence: false, multi: false, relevant: (c) => c.protocolCount > 0,
    classify: (c) => { const a = effectiveAvgSla(c); return a === null ? [] : [bk(avgSlaHours(a), FIELD_AVG_SLA_RANGES)] }, indicesOf: () => rangeIndices(FIELD_AVG_SLA_RANGES),
  },
  {
    engineKey: 'field', engineLabel: 'Manutenção', indicatorKey: 'technician',
    indicatorLabel: 'Técnicos', description: 'Técnico envolvido nos agendamentos (cliente soma cada técnico distinto).',
    presence: false, multi: true, relevant: (c) => c.protocolCount > 0,
    classify: (c) => c.technicians, indicesOf: (l) => l.fieldTechnicians,
  },

  // ── Instalação ──
  {
    engineKey: 'installation', engineLabel: 'Instalação', indicatorKey: 'reschedule',
    indicatorLabel: 'Reagendamentos sem improdutiva', description: 'Protocolo de instalação com mais reagendamentos do que improdutivas.',
    presence: false, multi: false, relevant: (c) => c.installProtocols > 0,
    classify: (c) => ((c.installReagProtocols ?? 0) > 0 ? ['protocolo'] : []), indicesOf: () => RESCHEDULE_INDICES.map((i) => ({ ...i })),
  },
  {
    engineKey: 'installation', engineLabel: 'Instalação', indicatorKey: 'improdutive',
    indicatorLabel: 'Improdutivas', description: 'Visita improdutiva da instalação por código de motivo (empresa −, cliente +).',
    presence: false, multi: true, relevant: (c) => c.installProtocols > 0,
    classify: (c) => Object.keys(c.installImprodCodes ?? {}), indicesOf: () => improdIndices(),
  },
  // M8/M12: trechos da jornada da 1ª instalação; trecho sem valor fica fora da
  // conta (é neutro na engine também).
  {
    engineKey: 'installation', engineLabel: 'Instalação', indicatorKey: 'saleToRegister',
    indicatorLabel: 'Venda → Cadastro (uMov)', description: 'Do envio no uMov ao cadastro do contrato (horas úteis, meta 1 h). Só venda externa com A1.',
    presence: false, multi: false, relevant: (c) => c.installJourney?.saleHours != null,
    classify: (c) => (c.installJourney?.saleHours != null ? [bk(c.installJourney.saleHours, SALE_TO_REGISTER_RANGES)] : []),
    indicesOf: () => rangeIndices(SALE_TO_REGISTER_RANGES),
  },
  {
    engineKey: 'installation', engineLabel: 'Instalação', indicatorKey: 'bkoTime',
    indicatorLabel: 'Cadastro → Agendamento (BKO)', description: 'Do cadastro do contrato à ação de agendar (horas úteis, meta 12 h).',
    presence: false, multi: false, relevant: (c) => c.installJourney?.bkoHours != null,
    classify: (c) => (c.installJourney?.bkoHours != null ? [bk(c.installJourney.bkoHours, BKO_TIME_RANGES)] : []),
    indicesOf: () => rangeIndices(BKO_TIME_RANGES),
  },
  {
    engineKey: 'installation', engineLabel: 'Instalação', indicatorKey: 'deliveryTime',
    indicatorLabel: 'Agendamento → Instalação (alocação)', description: 'Da ação de agendar à 1ª alocação do patrimônio (horas corridas, média fixa de 44 h).',
    presence: false, multi: false, relevant: (c) => c.installJourney?.installHours != null,
    classify: (c) => (c.installJourney?.installHours != null ? [bk(c.installJourney.installHours, DELIVERY_TIME_RANGES)] : []),
    indicesOf: () => rangeIndices(DELIVERY_TIME_RANGES),
  },
  {
    engineKey: 'installation', engineLabel: 'Instalação', indicatorKey: 'slaOverdue',
    indicatorLabel: 'SLAs Atrasados', description: 'Protocolos de instalação fora do prazo.',
    presence: false, multi: false, relevant: (c) => c.installProtocols > 0,
    classify: (c) => [installSlaKey(c.installSlaLateCount, c.installJourney?.early)], indicesOf: () => rangeIndices(installSlaIndices()),
  },
  {
    engineKey: 'installation', engineLabel: 'Instalação', indicatorKey: 'technician',
    indicatorLabel: 'Técnicos', description: 'Técnico que realizou a instalação (cliente soma cada técnico distinto).',
    presence: false, multi: true, relevant: (c) => c.installProtocols > 0,
    classify: (c) => c.installTechnicians, indicesOf: (l) => l.installTechnicians,
  },

  // ── Relacionamento ──
  {
    engineKey: 'relationship', engineLabel: 'Relacionamento', indicatorKey: 'protocolCount',
    indicatorLabel: 'Qtd. de Protocolos', description: 'Faixa de protocolos de relacionamento abertos.',
    presence: false, multi: false, relevant: (c) => c.relProtocolCount > 0,
    classify: (c) => [bk(c.relProtocolCount, REL_PROTOCOL_RANGES)], indicesOf: () => rangeIndices(REL_PROTOCOL_RANGES),
  },
  {
    engineKey: 'relationship', engineLabel: 'Relacionamento', indicatorKey: 'recurrence',
    indicatorLabel: 'Recorrência (Venda → Abertura)', description: 'Tempo médio entre a venda e a abertura dos protocolos.',
    presence: false, multi: false, relevant: (c) => c.relProtocolCount > 0,
    classify: (c) => [bk(c.relRecurrenceDays, RECURRENCE_RANGES)], indicesOf: () => rangeIndices(RECURRENCE_RANGES),
  },
  {
    engineKey: 'relationship', engineLabel: 'Relacionamento', indicatorKey: 'protocolType',
    indicatorLabel: 'Tipo de Protocolo', description: 'Tipo de protocolo aberto (cliente soma cada tipo distinto).',
    presence: false, multi: true, relevant: (c) => c.relProtocolCount > 0,
    classify: (c) => c.relTypes, indicesOf: (l) => l.relTypes,
  },
  {
    engineKey: 'relationship', engineLabel: 'Relacionamento', indicatorKey: 'cancelThreats',
    indicatorLabel: 'Ameaças de Cancelamento', description: 'Protocolos de intenção de cancelamento.',
    presence: false, multi: false, relevant: (c) => c.relProtocolCount > 0,
    classify: (c) => [bk(c.relCancelThreats, CANCEL_RANGES)], indicesOf: () => rangeIndices(CANCEL_RANGES),
  },
  {
    engineKey: 'relationship', engineLabel: 'Relacionamento', indicatorKey: 'attendant',
    indicatorLabel: 'Atendente', description: 'Atendente responsável (cliente soma cada atendente distinto).',
    presence: false, multi: true, relevant: (c) => c.relProtocolCount > 0,
    classify: (c) => c.relAttendants, indicesOf: (l) => l.attendants,
  },
  {
    engineKey: 'relationship', engineLabel: 'Relacionamento', indicatorKey: 'slaSatisfaction',
    indicatorLabel: 'Satisfação (SLA)', description: 'Atraso médio no atendimento (horas além do prazo).',
    presence: false, multi: false, relevant: (c) => c.relProtocolCount > 0,
    classify: (c) => [bk(c.relAvgOverageHours, SLA_SATISFACTION_RANGES)], indicesOf: () => rangeIndices(SLA_SATISFACTION_RANGES),
  },
]

// ─── Lift → pontuação sugerida ─────────────────────────────────
// lift 1 → 0 pts; lift 2 → −22; lift 3+ → −44; lift 0.5 → +11; lift 0 → +22.
// Risco (lift>1) pesa mais que proteção (limites assimétricos).
const SCALE = 22
function liftToPoints(lift: number): number {
  const capped = Math.min(lift, 3)
  const raw = -(capped - 1) * SCALE
  return Math.round(Math.max(-50, Math.min(25, raw)))
}

// Mínimos de amostra para arriscar uma sugestão: ao menos MIN_ACTIVE clientes
// ativos com o atributo, e — quando o atributo aparece entre cancelados — ao
// menos MIN_CANCELLED (evita sugestão forte tirada de 1-2 cancelados). Ausência
// total nos cancelados (cCount=0) é sinal protetor legítimo e é permitida.
const MIN_ACTIVE = 5
const MIN_CANCELLED = 3

// Conta, por chave de índice, quantos clientes relevantes batem (dedup p/ multi),
// e o tamanho da população relevante (denominador).
//
// PRESENÇA (ex.: "tem fatura em atraso"): o denominador é TODA a população
//   relevante — quem NÃO tem o atributo continua no denominador, senão a taxa
//   daria sempre 100%. matches = clientes com o atributo.
// CATEGÓRICO / MULTI (ex.: vendedor, modelo): o denominador é quem tem o
//   atributo definido (classify não-vazio) — trata dado ausente (idade/gênero)
//   naturalmente. Cada cliente conta uma vez por chave distinta.
function tally(clients: RealClient[], d: Descriptor) {
  const byKey = new Map<string, number>()
  let denom = 0
  for (const c of clients) {
    if (!d.relevant(c)) continue
    const keys = d.classify(c)
    if (d.presence) {
      denom++
      if (keys.length > 0) byKey.set('present', (byKey.get('present') ?? 0) + 1)
      continue
    }
    if (keys.length === 0) continue
    denom++
    const seen = new Set<string>()
    for (const k of keys) {
      if (!k || seen.has(k)) continue
      seen.add(k)
      byKey.set(k, (byKey.get(k) ?? 0) + 1)
    }
  }
  return { byKey, denom }
}

export interface BuildResult {
  groups: EngineGroup[]
  flat: IndicatorSuggestion[]
  indicatorCount: number
  indexCount: number          // índices com sugestão válida
  riskCount: number           // índices sugeridos como risco (pontos < 0)
}

// Constrói as sugestões para todos os indicadores.
// opts.skipEngines: engines a ignorar (ex.: 'network' enquanto não há dado de
// cancelados de rede) — não entram nos grupos nem nas contagens.
export function buildSuggestions(
  active: RealClient[],
  cancelled: RealClient[],
  lists: DynamicLists,
  opts: { skipEngines?: SuggestionEngineKey[] } = {},
): BuildResult {
  const skip = new Set(opts.skipEngines ?? [])
  const flat: IndicatorSuggestion[] = []
  let indexCount = 0
  let riskCount = 0

  // ONU (AutoISP) só entra quando os DOIS coortes têm o sinal materializado —
  // mesmo racional do gate de rede: lift sobre coorte sem dado seria espúrio.
  const onuReady = active.some(hasOnuSignal) && cancelled.some(hasOnuSignal)

  for (const d of DESCRIPTORS) {
    if (skip.has(d.engineKey)) continue
    if (d.requiresOnu && !onuReady) continue
    const A = tally(active, d)
    const C = tally(cancelled, d)
    // Titulares distintos por índice na base ativa (só quando há mínimo).
    const clientesAtivos = new Map<string, Set<string>>()
    if (d.minActiveClients) {
      for (const c of active) {
        if (!d.relevant(c)) continue
        for (const k of d.classify(c)) {
          if (!k) continue
          let set = clientesAtivos.get(k)
          if (!set) { set = new Set(); clientesAtivos.set(k, set) }
          set.add(titularOf(c))
        }
      }
    }
    const canonical = d.indicesOf(lists)

    const indices: IndexSuggestion[] = canonical.map((idx) => {
      const aCount = A.byKey.get(idx.key) ?? 0
      const cCount = C.byKey.get(idx.key) ?? 0
      const aRate = A.denom ? aCount / A.denom : 0
      const cRate = C.denom ? cCount / C.denom : 0
      const enough = aCount >= MIN_ACTIVE && aRate > 0 && (cCount === 0 || cCount >= MIN_CANCELLED)
        && (!d.minActiveClients || (clientesAtivos.get(idx.key)?.size ?? 0) >= d.minActiveClients)
      const lift = enough ? cRate / aRate : null
      const suggestedPoints = lift === null ? null : liftToPoints(lift)
      if (lift !== null) {
        indexCount++
        if ((suggestedPoints ?? 0) < 0) riskCount++
      }
      return {
        indexKey: idx.key, label: idx.label,
        activeCount: aCount, activeRate: aRate,
        cancelledCount: cCount, cancelledRate: cRate,
        lift, suggestedPoints, enough,
      }
    })

    // Ordena por impacto (|sugestão| desc); índices sem amostra vão para o fim.
    indices.sort((a, b) => {
      const ai = a.suggestedPoints === null ? -1 : Math.abs(a.suggestedPoints)
      const bi = b.suggestedPoints === null ? -1 : Math.abs(b.suggestedPoints)
      return bi - ai
    })

    flat.push({
      engineKey: d.engineKey, engineLabel: d.engineLabel,
      indicatorKey: d.indicatorKey, indicatorLabel: d.indicatorLabel,
      description: d.description, presence: d.presence, multi: d.multi,
      activeRelevant: A.denom, cancelledRelevant: C.denom,
      indices,
    })
  }

  // Agrupa por engine preservando a ordem do registro.
  const order: SuggestionEngineKey[] = (['financial', 'commercial', 'connection', 'network', 'field', 'installation', 'relationship'] as SuggestionEngineKey[]).filter((k) => !skip.has(k))
  const groups: EngineGroup[] = order.map((key) => {
    const items = flat.filter((f) => f.engineKey === key)
    return { engineKey: key, engineLabel: items[0]?.engineLabel ?? key, indicators: items }
  }).filter((g) => g.indicators.length > 0)

  return { groups, flat, indicatorCount: flat.length, indexCount, riskCount }
}

// ─── Listas dinâmicas a partir dos clientes (ativos ∪ cancelados) ──────────
// Fornece as categorias canônicas (vendedor/plano/modelo/…) que os indicadores
// dinâmicos usam. Rodado no servidor (base completa) e reusado no front p/ o
// "Aplicar" enxergar as chaves.
const distinctStr = (values: string[]): { key: string; label: string }[] => {
  const seen = new Set<string>()
  const out: { key: string; label: string }[] = []
  for (const v of values) { if (!v || seen.has(v)) continue; seen.add(v); out.push({ key: v, label: v }) }
  return out
}
export function deriveLists(clients: RealClient[]): DynamicLists {
  const flat = (fn: (c: RealClient) => string[]) => clients.flatMap(fn).filter(Boolean)
  const valSeen = new Set<string>()
  const planValues: { key: string; label: string }[] = []
  for (const c of clients) {
    const k = String(c.monthlyValue)
    if (c.monthlyValue > 0 && !valSeen.has(k)) { valSeen.add(k); planValues.push({ key: k, label: formatCurrency(c.monthlyValue) }) }
  }
  const genders = (vals: string[]) => distinctStr(vals).map((g) => ({ key: g.key, label: genderLabel(g.key) }))
  return {
    paymentForms: distinctStr(clients.map((c) => c.paymentForm)),
    sellers: distinctStr(clients.map((c) => c.seller)),
    plans: distinctStr(clients.map((c) => c.plan)),
    planValues,
    cities: distinctStr(clients.map((c) => c.city)),
    neighborhoods: distinctStr(clients.filter((c) => c.neighborhood).map((c) => hoodKey(c.city, c.neighborhood))),
    clientGenders: genders(clients.map((c) => c.clientGender)),
    sellerGenders: genders(clients.map((c) => c.sellerGender)),
    models: distinctStr(flat((c) => c.equipment)),
    reasons: distinctStr(flat((c) => c.reasons)),
    fieldTechnicians: distinctStr(flat((c) => c.technicians)),
    installTechnicians: distinctStr(flat((c) => c.installTechnicians)),
    relTypes: distinctStr(flat((c) => c.relTypes)),
    attendants: distinctStr(flat((c) => c.relAttendants)),
    netSites: distinctStr(clients.map((c) => c.netSite)),
    netConcentrators: distinctStr(clients.map((c) => c.netConcentrator)),
    netAccessPoints: distinctStr(clients.map((c) => c.netAccessPoint)),
    netSplitters: distinctStr(clients.map((c) => c.netSplitter)),
    netSlots: distinctStr(clients.map((c) => c.netSlot)),
    netPons: distinctStr(clients.map((c) => c.netPon)),
  }
}
