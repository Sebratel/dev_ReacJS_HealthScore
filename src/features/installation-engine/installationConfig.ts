import type {
  InstallationEngineConfig,
  InstallationIndicatorConfig,
  InstallationIndicatorKey,
} from '@/types'
import { RESCHEDULE_INDICES } from '@/features/field-engine/fieldConfig'
import { improdIndices } from '@/utils/improdutive'

// Chuva (PMO, 27/12/2026): na Instalação, a chuva pontua só pelo tempo de
// instalação (trecho Agendamento → Instalação). A improdutiva por chuva vale 0
// (e não entra no "2 ou mais") e o protocolo com chuva não conta como SLA
// atrasado (Q_INST_PROT). Mesma lista de INST_RAIN_CODES em registry.mjs.
export const INST_RAIN_CODES = ['INST.004', 'INST.005', 'MAN.004', 'MAN.005']
// Peso travado (não editável no Configurar; a config salva é ignorada): é
// regra, não ajuste de peso. Mudar exige nova decisão da PMO e alteração no código.
export const INST_RAIN_LOCK_REASON = 'Peso travado em 0 — regra da PMO (27/12/2026): na Instalação, a chuva pontua apenas pelo tempo de instalação (trecho Agendamento → Instalação). A improdutiva por chuva não pontua e não entra no "2 ou mais"; o protocolo com chuva não conta como SLA atrasado. Para mudar, é preciso nova decisão da PMO e alteração no código.'
// 2.015 (improdutiva sem código de motivo, formulário fora de uso desde 13/10/2026):
// só informativo, 0 ponto e travado (PMO P14, 27/12/2026).
export const INST_NO_CODE_KEY = '2.015'
export const INST_NO_CODE_LOCK_REASON = 'Peso travado em 0 — decisão da PMO (P14, 27/12/2026): o código 2.015 vem do formulário "2.015 - IMPRODUTIVO - Fechamento de Instalação de Fibra", que não registrava o motivo da visita (fora de uso desde 13/10/2026). Fica só informativo: sem o motivo não dá para saber se a causa foi do cliente ou da empresa. Para mudar, é preciso nova decisão da PMO e alteração no código.'
const installImprodIndices = () =>
  improdIndices().map((i) =>
    INST_RAIN_CODES.includes(i.key) ? { ...i, points: 0, locked: INST_RAIN_LOCK_REASON }
    : i.key === INST_NO_CODE_KEY ? { ...i, points: 0, locked: INST_NO_CODE_LOCK_REASON }
    : i)

export const INSTALL_INDICATOR_ORDER: InstallationIndicatorKey[] = [
  'scheduleCount', 'reschedule', 'improdutive', 'saleToRegister', 'bkoTime', 'deliveryTime', 'slaOverdue', 'technician',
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

// SLAs atrasados (qtd. fora do prazo). Pontos da PMO (27/12/2026): 0 / −10 / −25
// (antes +5 / −12 / −25; quem cumpre o prazo fica com 0, como na Manutenção).
export const SLA_OVERDUE_RANGES: Range[] = [
  { key: '0', label: 'Nenhum atraso', max: 0, defaultPoints: 0 },
  { key: '1', label: '1 atraso', max: 1, defaultPoints: -10 },
  { key: '2+', label: '2+ atrasos', max: Infinity, defaultPoints: -25 },
]
// Antecipado (PMO, 27/12/2026): sem atraso e a 1ª instalação alocada num dia
// ou turno antes do 1º agendamento = +10 (no lugar do 0 do "nenhum atraso").
// Exceção à regra geral "quem cumpre o combinado = 0", como o preventivo.
export const SLA_EARLY_INDEX = { key: 'antecipado', label: 'Antecipado (1ª instalação num dia ou turno antes do 1º agendamento)', points: 10 }
/** Chave da faixa do SLA: antecipado só quando não há atraso. */
export function slaBucketKey(lateCount: number, early?: boolean): string {
  if (!lateCount && early) return SLA_EARLY_INDEX.key
  return bucketByMax(lateCount, SLA_OVERDUE_RANGES).key
}
export const slaOverdueIndices = () => [{ ...SLA_EARLY_INDEX }, ...SLA_OVERDUE_RANGES.map((r) => ({ key: r.key, label: r.label, points: r.defaultPoints }))]

// ─── Jornada da 1ª instalação (itens M8 e M12, decididos em 06/11/2026) ──
// Três trechos, cada um com a sua régua: dentro da meta/referência = 0, acima
// pontua negativo (0 / −5 / −10 / −15). Pontos validados pela PMO em
// 27/12/2026 (antes +5 / −10 / −20 / −32; quem cumpre o combinado fica com 0).
// Trecho sem dado (venda interna, sem A1 do uMov, em aberto, sem alocação)
// fica neutro.
//
// Venda → cadastro: meta da área de 1 h útil (do envio no uMov ao cadastro).
export const SALE_TO_REGISTER_RANGES: Range[] = [
  { key: '<=1h', label: 'até 1 h útil (meta)', max: 1, defaultPoints: 0 },
  { key: '1-1.5h', label: 'até 1,5 h útil', max: 1.5, defaultPoints: -5 },
  { key: '1.5-2h', label: 'até 2 h úteis', max: 2, defaultPoints: -10 },
  { key: '2h+', label: 'acima de 2 h úteis', max: Infinity, defaultPoints: -15 },
]
// Cadastro → agendamento (BKO): meta da área de 12 h úteis.
export const BKO_TIME_RANGES: Range[] = [
  { key: '<=12h', label: 'até 12 h úteis (meta)', max: 12, defaultPoints: 0 },
  { key: '12-18h', label: 'até 18 h úteis', max: 18, defaultPoints: -5 },
  { key: '18-24h', label: 'até 24 h úteis', max: 24, defaultPoints: -10 },
  { key: '24h+', label: 'acima de 24 h úteis', max: Infinity, defaultPoints: -15 },
]
// Instalação (ação de agendar → 1ª alocação do patrimônio), horas corridas.
// Referência FIXA: média de mai a out/2026 — fixada para
// a nota não mudar de régua com o tempo nem reescrever o passado.
export const DELIVERY_REF_HOURS = 44
export const DELIVERY_TIME_RANGES: Range[] = [
  { key: '<=1x', label: 'até a média (44 h)', max: DELIVERY_REF_HOURS, defaultPoints: 0 },
  { key: '1-1.5x', label: 'até 1,5× a média (66 h)', max: DELIVERY_REF_HOURS * 1.5, defaultPoints: -5 },
  { key: '1.5-2x', label: 'até 2× a média (88 h)', max: DELIVERY_REF_HOURS * 2, defaultPoints: -10 },
  { key: '2x+', label: 'acima de 2× a média', max: Infinity, defaultPoints: -15 },
]

const rangeIndices = (rs: Range[]) => rs.map((r) => ({ key: r.key, label: r.label, points: r.defaultPoints }))

export const DEFAULT_INSTALLATION_CONFIG: InstallationEngineConfig = {
  indicators: {
    scheduleCount: {
      key: 'scheduleCount', label: 'Alterações de Agendamento (informativo)', dynamic: false, mode: 'manual',
      description: 'Informativo, sem pontos: visitas agendadas da instalação (horários de 30 minutos seguidos do mesmo protocolo contam 1). A agenda não guarda remarcação; a remarcação é medida em Improdutivas.',
      indices: rangeIndices(SCHEDULE_RANGES),
      query: 'SELECT count(visitas) FROM service_desk_slots sds ... (it.code LIKE \'ATV%\', com telefonia; tipo corporativo só se agendado no campo; horários seguidos do mesmo protocolo = 1 visita);',
    },
    reschedule: {
      key: 'reschedule', label: 'Reagendamentos sem improdutiva', dynamic: false, mode: 'manual',
      description: 'Protocolo de instalação com mais reagendamentos do que improdutivas registradas: −1 por protocolo, somado no contrato (PMO, 26/12/2026, igual à Manutenção). Reagendamento = relato do sistema "Reagendado para DD/MM/AAAA no turno da …" (o mesmo, gravado duas vezes no mesmo minuto, conta 1); conta também a remarcação antes da visita. Improdutiva = visita com código de motivo (1 por dia e código).',
      indices: RESCHEDULE_INDICES.map((i) => ({ ...i })),
      query: 'Q_INST_REAG: por protocolo, count(relatos "Reagendado para …") × count(improdutivas); conta o protocolo com reagendamentos > improdutivas;',
    },
    improdutive: {
      key: 'improdutive', label: 'Improdutivas', dynamic: false, mode: 'manual',
      description: 'Visitas improdutivas da instalação pelo código de motivo do relato (INST, MAN ou OPER — vale o significado do código). Pela empresa (inclui risco) −5; pelo cliente −1 (PMO, 26/12/2026; iguais na Manutenção). Chuva (INST.004/005, MAN.004/005) vale 0 na Instalação: pontua só pelo tempo de instalação (PMO, 27/12/2026). Conta 1 por visita (protocolo × dia) e código, inclusive em protocolo cancelado (a visita aconteceu). Duas ou mais improdutivas, de qualquer causa, valem −5 no total (PMO, 27/12/2026; antes soma com limite de −18).',
      indices: installImprodIndices(),
      query: 'SELECT código (MAN/INST/OPER no texto do relato), count(distinct (protocolo, dia do relato)) FROM reports r ... (it.code LIKE \'ATV%\', com telefonia; tipo corporativo só se agendado no campo; inclui protocolo cancelado) GROUP BY contrato, código;',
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
      description: 'Pontuação por protocolos de instalação fora do prazo (prazo do responsável no protocolo, assignment_incidents.responsible_final_date). M12: o prazo é medido até a 1ª alocação do patrimônio — o tempo do Financeiro não conta; sem alocação, vale o encerramento. Protocolo com improdutiva por chuva não conta como atrasado: a chuva pontua só pelo tempo de instalação (PMO, 27/12/2026). Antecipado (+10): sem atraso e a 1ª instalação com o patrimônio alocado num dia anterior, ou no mesmo dia num turno anterior, ao 1º agendamento (1ª reserva da agenda; compara turno, não horário).',
      indices: slaOverdueIndices(),
      query: 'SELECT count(*) WHERE (coalesce(1ª alocação, conclusion_date) > responsible_final_date OR em aberto vencido) AND NOT chuva (INST/MAN.004–005 no relato);',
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
