import type {
  InstallationEngineConfig,
  InstallationIndicatorConfig,
  InstallationIndicatorKey,
} from '@/types'
import { improdIndices } from '@/utils/improdutive'

export const INSTALL_INDICATOR_ORDER: InstallationIndicatorKey[] = [
  'scheduleCount', 'improdutive', 'saleToRegister', 'bkoTime', 'deliveryTime', 'slaOverdue', 'technician',
]

interface Range { key: string; label: string; max: number; defaultPoints: number }

export function bucketByMax(value: number, ranges: Range[]): { key: string; label: string } {
  const r = ranges.find((x) => value <= x.max) ?? ranges[ranges.length - 1]
  return { key: r.key, label: r.label }
}

// Alterações de agendamento — informativo desde 03/11/2026: a agenda não guarda
// remarcação e quase toda instalação tem 1 visita, então pontuar aqui tirava −3
// de todo cliente instalado. A remarcação passou a ser medida em Improdutivas.
export const SCHEDULE_RANGES: Range[] = [
  { key: '0', label: 'Sem agendamento', max: 0, defaultPoints: 0 },
  { key: '1-2', label: '1 a 2 agendamentos', max: 2, defaultPoints: 0 },
  { key: '3-5', label: '3 a 5 agendamentos', max: 5, defaultPoints: 0 },
  { key: '6+', label: '6+ agendamentos', max: Infinity, defaultPoints: 0 },
]

// Média de SLA do protocolo (dias até conclusão). Saiu da pontuação no M8
// (06/11/2026): o trecho Instalação mede o mesmo tempo, até a alocação. Fica
// exportada só para quem ainda lê o dado antigo.
export const AVG_SLA_RANGES: Range[] = [
  { key: '<=1d', label: '≤ 1 dia', max: 1, defaultPoints: 5 },
  { key: '1-3d', label: '1 a 3 dias', max: 3, defaultPoints: 0 },
  { key: '3-7d', label: '3 a 7 dias', max: 7, defaultPoints: -10 },
  { key: '7-15d', label: '7 a 15 dias', max: 15, defaultPoints: -20 },
  { key: '15+d', label: '15+ dias', max: Infinity, defaultPoints: -32 },
]

// SLAs atrasados (qtd. fora do prazo)
export const SLA_OVERDUE_RANGES: Range[] = [
  { key: '0', label: 'Nenhum atraso', max: 0, defaultPoints: 5 },
  { key: '1', label: '1 atraso', max: 1, defaultPoints: -12 },
  { key: '2+', label: '2+ atrasos', max: Infinity, defaultPoints: -25 },
]

// ─── Jornada da 1ª instalação (itens M8 e M12, decididos em 06/11/2026) ──
// Três trechos, cada um com a sua régua; acima da referência pontua negativo,
// abaixo pontua positivo. Os pontos são SUGESTÃO: quem valida é o PMO do
// projeto, na revisão final. Trecho sem dado (venda interna, sem A1 do uMov,
// em aberto, sem alocação) fica neutro.
//
// Venda → cadastro: meta da área de 1 h útil (do envio no uMov ao cadastro).
export const SALE_TO_REGISTER_RANGES: Range[] = [
  { key: '<=1h', label: 'até 1 h útil (meta)', max: 1, defaultPoints: 5 },
  { key: '1-1.5h', label: 'até 1,5 h útil', max: 1.5, defaultPoints: -10 },
  { key: '1.5-2h', label: 'até 2 h úteis', max: 2, defaultPoints: -20 },
  { key: '2h+', label: 'acima de 2 h úteis', max: Infinity, defaultPoints: -32 },
]
// Cadastro → agendamento (BKO): meta da área de 12 h úteis.
export const BKO_TIME_RANGES: Range[] = [
  { key: '<=12h', label: 'até 12 h úteis (meta)', max: 12, defaultPoints: 5 },
  { key: '12-18h', label: 'até 18 h úteis', max: 18, defaultPoints: -10 },
  { key: '18-24h', label: 'até 24 h úteis', max: 24, defaultPoints: -20 },
  { key: '24h+', label: 'acima de 24 h úteis', max: Infinity, defaultPoints: -32 },
]
// Instalação (ação de agendar → 1ª alocação do patrimônio), horas corridas.
// Referência FIXA: média de mai a out/2026 — fixada para
// a nota não mudar de régua com o tempo nem reescrever o passado.
export const DELIVERY_REF_HOURS = 44
export const DELIVERY_TIME_RANGES: Range[] = [
  { key: '<=1x', label: 'até a média (44 h)', max: DELIVERY_REF_HOURS, defaultPoints: 5 },
  { key: '1-1.5x', label: 'até 1,5× a média (66 h)', max: DELIVERY_REF_HOURS * 1.5, defaultPoints: -10 },
  { key: '1.5-2x', label: 'até 2× a média (88 h)', max: DELIVERY_REF_HOURS * 2, defaultPoints: -20 },
  { key: '2x+', label: 'acima de 2× a média', max: Infinity, defaultPoints: -32 },
]

const rangeIndices = (rs: Range[]) => rs.map((r) => ({ key: r.key, label: r.label, points: r.defaultPoints }))

export const DEFAULT_INSTALLATION_CONFIG: InstallationEngineConfig = {
  indicators: {
    scheduleCount: {
      key: 'scheduleCount', label: 'Alterações de Agendamento (informativo)', dynamic: false, mode: 'manual',
      description: 'Informativo, sem pontos: visitas agendadas da instalação (horários de 30 minutos seguidos do mesmo protocolo contam 1). A agenda não guarda remarcação; a remarcação é medida em Improdutivas.',
      indices: rangeIndices(SCHEDULE_RANGES),
      query: 'SELECT count(visitas) FROM service_desk_slots sds ... (it.code LIKE \'ATV%\', sem telefonia; tipo corporativo só se agendado no campo; horários seguidos do mesmo protocolo = 1 visita);',
    },
    improdutive: {
      key: 'improdutive', label: 'Improdutivas', dynamic: false, mode: 'manual',
      description: 'Visitas improdutivas da instalação pelo código de motivo do relato (INST, MAN ou OPER — vale o significado do código). Causa da empresa (inclui chuva e risco) conta contra; ação do cliente atendida como ele pediu conta a favor. Conta 1 por visita (protocolo × dia) e código, inclusive em protocolo cancelado (a visita aconteceu). Pontos somados, com limite de −18 contra e +5 a favor.',
      indices: improdIndices(),
      query: 'SELECT código (MAN/INST/OPER no texto do relato), count(distinct (protocolo, dia do relato)) FROM reports r ... (it.code LIKE \'ATV%\', sem telefonia; tipo corporativo só se agendado no campo; inclui protocolo cancelado) GROUP BY contrato, código;',
    },
    saleToRegister: {
      key: 'saleToRegister', label: 'Venda → Cadastro (uMov)', dynamic: false, mode: 'manual',
      description: 'Venda externa: do envio do pedido no uMov (A1, último envio do ciclo até o cadastro) ao cadastro do contrato, em horas úteis do BKO (seg–sex 8h–21h, sáb e feriado 8h–17h, domingo não conta). Meta da área: 1 h. Só a 1ª instalação do contrato. Venda interna (o vendedor faz o próprio cadastro), venda sem A1 e contrato antigo ficam neutros.',
      indices: rangeIndices(SALE_TO_REGISTER_RANGES),
      query: 'Data Hub umovme-ciclos-bko + umuvme-sls-bko (A1) × Q_INST_JOURNEY (cadastro do contrato); cruzamento por CPF com as regras do SLA BKO.',
    },
    bkoTime: {
      key: 'bkoTime', label: 'Cadastro → Agendamento (BKO)', dynamic: false, mode: 'manual',
      description: 'Do cadastro do contrato à ação de agendar do BKO (1º relato de agendamento, não o horário reservado), em horas úteis do BKO. Meta da área: 12 h. Só a 1ª instalação do contrato; em contrato antigo (protocolo aberto mais de 24 h depois do contrato) começa na abertura do protocolo.',
      indices: rangeIndices(BKO_TIME_RANGES),
      query: 'SELECT min(r.beginning_date) FROM reports r WHERE relato de agendamento ... (1ª instalação ATV do contrato) — Q_INST_JOURNEY',
    },
    deliveryTime: {
      key: 'deliveryTime', label: 'Agendamento → Instalação (alocação)', dynamic: false, mode: 'manual',
      description: 'Da ação de agendar do BKO à 1ª alocação do patrimônio (entrega ao cliente), em horas corridas — visão do cliente. O tempo do Financeiro não entra. Referência fixa: média de 44 h (mai–out/2026); acima pontua negativo. Só a 1ª instalação do contrato; sem alocação fica neutro.',
      indices: rangeIndices(DELIVERY_TIME_RANGES),
      query: 'SELECT min(plis.created) FROM patrimony_packing_lists ppl JOIN patrimony_packing_list_items plis ... (1ª instalação ATV do contrato) — Q_INST_JOURNEY',
    },
    slaOverdue: {
      key: 'slaOverdue', label: 'SLAs Atrasados', dynamic: false, mode: 'manual',
      description: 'Pontuação por protocolos de instalação fora do prazo (prazo do responsável no protocolo, assignment_incidents.responsible_final_date). M12: o prazo é medido até a 1ª alocação do patrimônio — o tempo do Financeiro não conta; sem alocação, vale o encerramento.',
      indices: rangeIndices(SLA_OVERDUE_RANGES),
      query: 'SELECT count(*) WHERE coalesce(1ª alocação, conclusion_date) > responsible_final_date OR (em aberto vencido);',
    },
    technician: {
      key: 'technician', label: 'Técnicos', dynamic: true, mode: 'manual', indices: [],
      description: 'Pontuação por técnico que realizou a instalação. O cliente soma a nota de cada técnico distinto.',
      query: 'SELECT p2.name FROM service_desk_slots sds JOIN people p2 ON p2.id = sds.resource_id ...;',
    },
  },
}

export function cloneDefaultInstallationConfig(): InstallationEngineConfig {
  return {
    indicators: Object.fromEntries(
      Object.entries(DEFAULT_INSTALLATION_CONFIG.indicators).map(([k, v]) => [
        k, { ...v, indices: v.indices.map((i) => ({ ...i })) },
      ]),
    ) as Record<InstallationIndicatorKey, InstallationIndicatorConfig>,
  }
}
