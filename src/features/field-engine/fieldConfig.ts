import type {
  FieldEngineConfig,
  FieldIndicatorConfig,
  FieldIndicatorKey,
} from '@/types'
import { improdIndices } from '@/utils/improdutive'
import { CLIENT_REQ_INDICES } from './clientRequest'

export const FIELD_INDICATOR_ORDER: FieldIndicatorKey[] = [
  'protocolCount', 'reasons', 'scheduleCount', 'improdutive', 'clientRequest', 'slaOverdue', 'avgSla', 'technician',
]

interface Range { key: string; label: string; max: number; defaultPoints: number }

// Encontra a faixa de um valor (primeiro range cujo max >= valor)
export function bucketByMax(value: number, ranges: Range[]): { key: string; label: string } {
  const r = ranges.find((x) => value <= x.max) ?? ranges[ranges.length - 1]
  return { key: r.key, label: r.label }
}

// Protocolos POR MÊS de exposição (item M2, 03/11/2026 — ver exposure.ts).
// As chaves continuam as da contagem antiga para manter as notas já gravadas na
// config oficial. Os limites traduzem a contagem antiga para uma janela de ~10
// meses (01/01 a 03/11/2026), no ponto médio entre uma contagem e a seguinte:
// contrato anterior à janela fica na mesma faixa de antes; contrato novo passa a
// pesar pelo tempo que teve. Provisório até a recalibração pelo lift (Cancelados).
export const PROTOCOL_RANGES: Range[] = [
  { key: '1', label: 'até 0,15/mês (≈ 1 em 10 meses)', max: 0.15, defaultPoints: 0 },
  { key: '2-3', label: '0,15 a 0,35/mês (≈ 2 a 3 em 10 meses)', max: 0.35, defaultPoints: -5 },
  { key: '4-6', label: '0,35 a 0,65/mês (≈ 4 a 6 em 10 meses)', max: 0.65, defaultPoints: -12 },
  { key: '7-10', label: '0,65 a 1,05/mês (≈ 7 a 10 em 10 meses)', max: 1.05, defaultPoints: -20 },
  { key: '11+', label: 'acima de 1,05/mês (≈ 11+ em 10 meses)', max: Infinity, defaultPoints: -30 },
]

// Agendamentos (tentativas) — mais remarcações = pior
export const SCHEDULE_RANGES: Range[] = [
  { key: '0', label: 'Sem agendamento', max: 0, defaultPoints: 0 },
  { key: '1-2', label: '1 a 2 agendamentos', max: 2, defaultPoints: 0 },
  { key: '3-5', label: '3 a 5 agendamentos', max: 5, defaultPoints: 0 },
  { key: '6+', label: '6+ agendamentos', max: Infinity, defaultPoints: 0 },
]


// SLAs atrasados (qtd. de protocolos fora do prazo)
export const SLA_OVERDUE_RANGES: Range[] = [
  { key: '0', label: 'Nenhum atraso', max: 0, defaultPoints: 5 },
  { key: '1', label: '1 atraso', max: 1, defaultPoints: -10 },
  { key: '2-3', label: '2 a 3 atrasos', max: 3, defaultPoints: -20 },
  { key: '4+', label: '4+ atrasos', max: Infinity, defaultPoints: -32 },
]

// Média de SLA (dias para conclusão) — mais demorado = pior
export const AVG_SLA_RANGES: Range[] = [
  { key: '<=1d', label: '≤ 1 dia', max: 1, defaultPoints: 5 },
  { key: '1-3d', label: '1 a 3 dias', max: 3, defaultPoints: 0 },
  { key: '3-7d', label: '3 a 7 dias', max: 7, defaultPoints: -8 },
  { key: '7-15d', label: '7 a 15 dias', max: 15, defaultPoints: -18 },
  { key: '15+d', label: '15+ dias', max: Infinity, defaultPoints: -30 },
]

const rangeIndices = (rs: Range[]) => rs.map((r) => ({ key: r.key, label: r.label, points: r.defaultPoints }))

// Configuração padrão. Faixas têm gradiente inicial; motivos/técnicos começam em 0
// e são sincronizados do banco (store.syncFieldLists).
export const DEFAULT_FIELD_CONFIG: FieldEngineConfig = {
  indicators: {
    protocolCount: {
      key: 'protocolCount', label: 'Protocolos por mês', dynamic: false, mode: 'manual',
      description: 'Pontuação por faixa de protocolos de reparo por mês de exposição (protocolos ÷ meses desde 01/01/2026 ou desde o contrato, se mais novo; mínimo 1 mês). Cliente novo com protocolo pesa mais. Contam só reparos feitos pela equipe de campo. Ficam fora: suporte remoto (catálogo Suporte Técnico, em qualquer equipe), Operações Corporativas sem agendamento de campo, prevenção, instalação, protocolos cancelados e protocolos de outras áreas (lista de tipos e equipes em scripts/queries/registry.mjs).',
      indices: rangeIndices(PROTOCOL_RANGES),
      query: 'SELECT count(distinct a.id) FROM assignments a ... WHERE tipo em FIELD_MAINT_CODES AND equipe em FIELD_TEAMS AND contract = :contractId; ÷ max(meses de exposição, 1)',
    },
    reasons: {
      key: 'reasons', label: 'Motivos', dynamic: true, mode: 'manual', indices: [],
      description: 'Pontuação por motivo de abertura (categorias 1-4). O cliente soma a nota de cada motivo distinto.',
      query: 'SELECT unnest(categorias 1-4) FROM solicitation_service_categories ...;',
    },
    scheduleCount: {
      key: 'scheduleCount', label: 'Agendamentos (informativo)', dynamic: false, mode: 'manual',
      description: 'Informativo, sem pontos (item M6): visitas agendadas, com horários de 30 minutos seguidos do mesmo protocolo contando 1 visita. A agenda não guarda remarcação e quase todo protocolo tem 1 visita, então pontuar aqui repetiria a contagem de protocolos. A remarcação passou a ser medida em Improdutivas.',
      indices: rangeIndices(SCHEDULE_RANGES),
      query: 'SELECT count(visitas) FROM service_desk_slots sds ... (horários seguidos do mesmo protocolo = 1 visita);',
    },
    improdutive: {
      key: 'improdutive', label: 'Improdutivas', dynamic: false, mode: 'manual',
      description: 'Visitas improdutivas pelo código de motivo do relato. Causa da empresa (inclui chuva e risco) conta contra; ação do cliente atendida como ele pediu conta a favor. Conta 1 por visita (protocolo × dia) e código, inclusive em protocolo cancelado (a visita aconteceu). Pontos somados, com limite de −18 contra e +5 a favor. Tabela de códigos em src/utils/improdutive.ts.',
      indices: improdIndices(),
      query: 'SELECT código (MAN/INST/OPER no texto do relato), count(distinct (protocolo, dia do relato)) FROM reports r ... (inclui protocolo cancelado) GROUP BY contrato, código;',
    },
    clientRequest: {
      key: 'clientRequest', label: 'Agendamento a pedido do cliente', dynamic: false, mode: 'manual',
      description: 'Protocolo marcado a pedido do cliente (checklist de abertura; sem ele, a máscara do relato; a partir de 01/11/2026 só o checklist). Atendido no dia pedido e sem improdutiva: conta a favor, o atraso não conta e sai da Média de SLA. Remarcado pelo cliente: neutro. Improdutiva da empresa ou encerrado depois do dia pedido: protocolo normal e conta contra. Pontos por protocolo, limite +5 / −9.',
      indices: CLIENT_REQ_INDICES.map((i) => ({ ...i })),
      query: 'Q_FIELD_CLIENT_REQ: checklist/máscara + agenda + códigos de improdutiva → ok / neutro / falha por protocolo;',
    },
    slaOverdue: {
      key: 'slaOverdue', label: 'SLAs Atrasados', dynamic: false, mode: 'manual',
      description: 'Pontuação por quantidade de protocolos concluídos/abertos fora do prazo (prazo do responsável no protocolo, assignment_incidents.responsible_final_date).',
      indices: rangeIndices(SLA_OVERDUE_RANGES),
      query: 'SELECT count(*) WHERE conclusion_date > responsible_final_date OR (em aberto e vencido);',
    },
    avgSla: {
      key: 'avgSla', label: 'Média de SLA', dynamic: false, mode: 'manual',
      description: 'Pontuação por faixa de tempo médio de conclusão (created → conclusion_date), só com os protocolos encerrados. Contrato só com protocolos em aberto fica sem leitura e não pontua.',
      indices: rangeIndices(AVG_SLA_RANGES),
      query: 'SELECT avg(conclusion_date - created) FROM assignments a ...;',
    },
    technician: {
      key: 'technician', label: 'Técnicos', dynamic: true, mode: 'manual', indices: [],
      description: 'Pontuação por técnico envolvido nos agendamentos. O cliente soma a nota de cada técnico distinto.',
      query: 'SELECT p2.name FROM service_desk_slots sds JOIN people p2 ON p2.id = sds.resource_id ...;',
    },
  },
}

export function cloneDefaultFieldConfig(): FieldEngineConfig {
  return {
    indicators: Object.fromEntries(
      Object.entries(DEFAULT_FIELD_CONFIG.indicators).map(([k, v]) => [
        k, { ...v, indices: v.indices.map((i) => ({ ...i })) },
      ]),
    ) as Record<FieldIndicatorKey, FieldIndicatorConfig>,
  }
}
