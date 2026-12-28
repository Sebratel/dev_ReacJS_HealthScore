import type {
  FieldEngineConfig,
  FieldIndicatorConfig,
  FieldIndicatorKey,
} from '@/types'
import { improdIndices } from '@/utils/improdutive'
import { CLIENT_REQ_INDICES } from './clientRequest'

export const FIELD_INDICATOR_ORDER: FieldIndicatorKey[] = [
  'protocolCount', 'reasons', 'scheduleCount', 'reschedule', 'improdutive', 'clientRequest', 'preventive', 'slaOverdue', 'avgSla', 'technician',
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
  { key: '0', label: 'Nenhum atraso', max: 0, defaultPoints: 0 }, // PMO 26/12/2026: cumprir o prazo = 0 (antes +5)
  { key: '1', label: '1 atraso', max: 1, defaultPoints: -10 },
  { key: '2-3', label: '2 a 3 atrasos', max: 3, defaultPoints: -20 },
  { key: '4+', label: '4+ atrasos', max: Infinity, defaultPoints: -32 },
]

// Média de SLA em HORAS (PMO, 26/12/2026; antes em dias). Chaves novas: a nota
// gravada na régua de dias não passa para a de horas. Os dois últimos limites
// (168 h = 7 dias e 360 h = 15 dias) vêm da régua antiga e foram confirmados (27/12/2026).
export const AVG_SLA_RANGES: Range[] = [
  { key: '<=12h', label: 'até 12 h', max: 12, defaultPoints: 0 }, // 27/12/2026: 0 (era +5; RG-02, cumprir = 0)
  { key: '12-72h', label: '12 a 72 h', max: 72, defaultPoints: 0 },
  { key: '72-168h', label: '72 a 168 h (3 a 7 dias)', max: 168, defaultPoints: -8 },
  { key: '168-360h', label: '168 a 360 h (7 a 15 dias)', max: 360, defaultPoints: -18 },
  { key: '360h+', label: 'acima de 360 h (15 dias)', max: Infinity, defaultPoints: -30 },
]
/** Média de SLA em horas, para a régua acima (a carga guarda em dias). */
export const avgSlaHours = (days: number) => days * 24

// Preventivo executado (PMO, 26/12/2026): pontos POR MÊS com preventivo,
// no máximo 1 por mês. A ideia da PMO é que o preventivo de qualidade melhore a
// nota do cliente; a evolução é acompanhada (lift).
// Reagendamentos sem improdutiva (PMO, 26/12/2026; igual na Instalação): −1 por
// protocolo com mais reagendamentos ("Reagendado para …" no relato) do que
// improdutivas registradas. Somado no contrato.
export const RESCHEDULE_INDICES = [{ key: 'protocolo', label: 'Por protocolo com mais reagendamentos que improdutivas', points: -1 }]

export const PREVENT_INDICES = [{ key: 'mes', label: 'Por mês com preventivo executado', points: 10 }]

const rangeIndices = (rs: Range[]) => rs.map((r) => ({ key: r.key, label: r.label, points: r.defaultPoints }))

// Configuração padrão. Faixas têm gradiente inicial; motivos/técnicos começam em 0
// e são sincronizados do banco (store.syncFieldLists).
export const DEFAULT_FIELD_CONFIG: FieldEngineConfig = {
  indicators: {
    protocolCount: {
      key: 'protocolCount', label: 'Protocolos por mês', dynamic: false, mode: 'manual',
      description: 'Pontuação por faixa de protocolos de reparo por mês de exposição (protocolos ÷ meses na janela móvel — 12 meses fechados mais o mês corrente, até a carga — ou desde o contrato, se mais novo; mínimo 1 mês). Cliente novo com protocolo pesa mais. Contam só reparos feitos pela equipe de campo. Ficam fora: suporte remoto (catálogo Suporte Técnico, em qualquer equipe), Operações Corporativas sem agendamento de campo, prevenção (conta a favor em Preventivos), instalação, protocolos cancelados e protocolos de outras áreas (lista de tipos e equipes em scripts/queries/registry.mjs).',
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
    reschedule: {
      key: 'reschedule', label: 'Reagendamentos sem improdutiva', dynamic: false, mode: 'manual',
      description: 'Protocolo com mais reagendamentos do que improdutivas registradas: −1 por protocolo, somado no contrato (PMO, 26/12/2026, igual à Instalação). Reagendamento = relato do sistema "Reagendado para DD/MM/AAAA no turno da …" (o mesmo, gravado duas vezes no mesmo minuto, conta 1); conta também a remarcação antes da visita. Improdutiva = visita com código de motivo (1 por dia e código).',
      indices: RESCHEDULE_INDICES.map((i) => ({ ...i })),
      query: 'Q_FIELD_REAG: por protocolo, count(relatos "Reagendado para …") × count(improdutivas); conta o protocolo com reagendamentos > improdutivas;',
    },
    improdutive: {
      key: 'improdutive', label: 'Improdutivas', dynamic: false, mode: 'manual',
      description: 'Visitas improdutivas pelo código de motivo do relato: pela empresa (inclui chuva e risco) −5; pelo cliente −1 (PMO, 26/12/2026, igual à Instalação). Conta 1 por visita (protocolo × dia) e código, inclusive em protocolo cancelado (a visita aconteceu). Duas ou mais improdutivas, de qualquer causa, valem −5 no total (PMO, 27/12/2026; antes soma com limite de −18). Tabela de códigos em src/utils/improdutive.ts.',
      indices: improdIndices(),
      query: 'SELECT código (MAN/INST/OPER no texto do relato), count(distinct (protocolo, dia do relato)) FROM reports r ... (inclui protocolo cancelado) GROUP BY contrato, código;',
    },
    clientRequest: {
      key: 'clientRequest', label: 'Agendamento a pedido do cliente', dynamic: false, mode: 'manual',
      description: 'Protocolo marcado a pedido do cliente (checklist de abertura; sem ele, a máscara do relato; a partir de 01/11/2026 só o checklist). Atendido no dia pedido, sem improdutiva da empresa: 0 ponto e o atraso não conta. Não atendido (improdutiva da empresa ou encerrado depois do dia pedido): −5 por protocolo e o atraso conta. Todo protocolo a pedido do cliente sai da Média de SLA. Limite de −10.',
      indices: CLIENT_REQ_INDICES.map((i) => ({ ...i })),
      query: 'Q_FIELD_CLIENT_REQ: checklist/máscara + agenda + códigos de improdutiva → ok / neutro / falha por protocolo;',
    },
    preventive: {
      key: 'preventive', label: 'Preventivos', dynamic: false, mode: 'manual',
      description: 'A favor: pontos por mês com protocolo de prevenção executado (agendado no campo e concluído, não cancelado; tipos 136, 138 e 147), no máximo 1 por mês, na janela móvel. O mês é o da conclusão. O preventivo não conta como reparo (Protocolos por mês), nem no SLA. O contrato que só teve preventivo entra no módulo (PMO, 26/12/2026).',
      indices: PREVENT_INDICES.map((i) => ({ ...i })),
      query: 'Q_FIELD_PREVENT: count(distinct mês da conclusão) dos protocolos FIELD_PREVENT_CODES agendados no campo e concluídos;',
    },
    slaOverdue: {
      key: 'slaOverdue', label: 'SLAs Atrasados', dynamic: false, mode: 'manual',
      description: 'Pontuação por quantidade de protocolos concluídos/abertos fora do prazo (prazo do responsável no protocolo, assignment_incidents.responsible_final_date).',
      indices: rangeIndices(SLA_OVERDUE_RANGES),
      query: 'SELECT count(*) WHERE conclusion_date > responsible_final_date OR (em aberto e vencido);',
    },
    avgSla: {
      key: 'avgSla', label: 'Média de SLA', dynamic: false, mode: 'manual',
      description: 'Pontuação por faixa de tempo médio de conclusão em HORAS (created → conclusion_date), só com os protocolos encerrados e sem os protocolos a pedido do cliente. Contrato só com protocolos em aberto (ou só a pedido do cliente) fica sem leitura e não pontua.',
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
