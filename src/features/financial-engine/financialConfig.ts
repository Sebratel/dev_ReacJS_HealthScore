import type {
  FinancialEngineConfig,
  FinancialIndicatorConfig,
  FinancialIndicatorKey,
} from '@/types'
import type { Degrau } from './recurrence'

// ─── Regras do Financeiro (revisão da PMO, 26/12/2026 — FIN-01) ─────────────
// Janela (RG-01): os 12 meses fechados mais o mês em andamento, até o dia de
// referência (ativo: dia anterior à carga; cancelado: dia do cancelamento). A fatura entra pelo VENCIMENTO; desbloqueio
// e renegociação pela data do evento. Cálculo da janela no SQL (registry.mjs)
// e das faixas em scripts/fin/financialJoin.mjs, os dois iguais para ativos e
// cancelados.
//
// Teto de 100 (PMO): a soma do pior caso dos indicadores é exatamente −100 —
// atraso −40, confiança −25, renegociação −25, forma de pagamento −10.

// ─── Faturas atrasadas (pagas OU em aberto) — um indicador só ──────────────
// Vale o PIOR atraso entre as faturas que venceram na janela: a paga conta os
// dias até o pagamento; a ainda em aberto conta os dias até a data de
// referência (D10-5). Fatura renegociada não conta aqui (conta em
// Renegociações). `maxDias` é o teto INCLUSIVO da faixa. Chaves novas (a1_5…)
// para a nota gravada na régua antiga não casar com as faixas novas.
export interface FinRange { key: string; label: string; maxDias: number; defaultPoints: number }

export const LATE_RANGES: FinRange[] = [
  { key: 'a1_5', label: 'Atraso de 1 a 5 dias', maxDias: 5, defaultPoints: -5 },
  { key: 'a6_8', label: 'Atraso de 6 a 8 dias', maxDias: 8, defaultPoints: -10 },
  { key: 'a9_14', label: 'Atraso de 9 a 14 dias', maxDias: 14, defaultPoints: -20 },
  { key: 'a15_19', label: 'Atraso de 15 a 19 dias', maxDias: 19, defaultPoints: -25 },
  { key: 'a20_29', label: 'Atraso de 20 a 29 dias', maxDias: 29, defaultPoints: -30 },
  { key: 'a30_44', label: 'Atraso de 30 a 44 dias', maxDias: 44, defaultPoints: -35 },
  { key: 'a45p', label: 'Atraso de 45 dias ou mais', maxDias: Infinity, defaultPoints: -40 },
]

// ─── Faturas em dia — o único ponto positivo do módulo ─────────────────────
// Só para o contrato SEM NENHUM atraso na janela (nem pago nem em aberto): o
// bônus não pode apagar um atraso (problema do D5-1). Entre as faturas pagas,
// vale o comportamento predominante; empate fica com "no dia".
export const ON_TIME_INDICES: [string, string, number][] = [
  ['ed_antes', 'Sem atraso, paga antes do vencimento', 10],
  ['ed_no_dia', 'Sem atraso, paga no dia do vencimento', 5],
]

// ─── Forma de pagamento ─────────────────────────────────────────────────────
// Pix automático 0 e as demais perdem pontos. As chaves são os títulos REAIS de
// `contract_types`. Os tipos fora desta lista ("exceção": Corporativo, Cortesia,
// Fat. Especial, P. Jurídica, Cartão…) ficam em 0 (D5-2). Como as chaves são as
// mesmas de antes, a config gravada guarda os pontos antigos: depois de
// publicar, "Restaurar padrão" no Configurar do Financeiro.
export const PAYMENT_METHOD_INDICES: [string, string, number][] = [
  ['PF - ANUAL - PIX AUTOMÁTICO', 'Anual · Pix automático', 0],
  ['PF - MENSAL - E-MAIL', 'Mensal · E-mail', -1],
  ['PF - ANUAL - DIGITAL', 'Anual · Digital', -3],
  ['PF - ANUAL - E-MAIL', 'Anual · E-mail', -5],
  ['PF - ANUAL - CORREIO', 'Anual · Correio', -10],
]

// ─── Desbloqueio por confiança e renegociação ───────────────────────────────
// Conta EVENTOS: o desbloqueio uma vez por fatura (o evento do Voalle não traz
// a fatura; ela vem do último bloqueio antes do desbloqueio) e a renegociação
// uma vez por fatura renegociada. "Recorrente" = eventos em meses seguidos; a
// faixa recorrente vem da MAIOR sequência de meses seguidos, a eventual do
// número de eventos. Desbloqueio de bloqueio indevido (conta já paga antes do
// bloqueio — falha de processo, P-1) não conta.
//
// Atenção (tabela da PMO, 26/12/2026): na confiança, a escada recorrente é MAIS
// LEVE que a eventual (2 meses seguidos −5 × 2 desbloqueios espalhados −10).
// Mantida como a PMO definiu (conferida com a tabela recebida em
// 27/12/2026). Levada à PMO para reavaliar; sugestão: valer o pior das duas escadas.
export const TRUST_NEVER_POINTS = 0
export const TRUST_EVENTUAL: Degrau[] = [
  { key: 't1', label: 'Eventual · 1 desbloqueio', ateMeses: 1, defaultPoints: -5 },
  { key: 't2', label: 'Eventual · 2 desbloqueios', ateMeses: 2, defaultPoints: -10 },
  { key: 't3', label: 'Eventual · 3 desbloqueios', ateMeses: 3, defaultPoints: -15 },
  { key: 't4', label: 'Eventual · 4 desbloqueios', ateMeses: 4, defaultPoints: -20 },
  { key: 't5p', label: 'Eventual · 5 desbloqueios ou mais', ateMeses: Infinity, defaultPoints: -25 },
]
export const TRUST_RECORRENTE: Degrau[] = [
  { key: 'r2', label: 'Recorrente · 2 meses seguidos', ateMeses: 2, defaultPoints: -5 },
  { key: 'r3_5', label: 'Recorrente · 3 a 5 meses seguidos', ateMeses: 5, defaultPoints: -10 },
  { key: 'r6_8', label: 'Recorrente · 6 a 8 meses seguidos', ateMeses: 8, defaultPoints: -15 },
  { key: 'r9_11', label: 'Recorrente · 9 a 11 meses seguidos', ateMeses: 11, defaultPoints: -20 },
  { key: 'r12p', label: 'Recorrente · 12 meses seguidos', ateMeses: Infinity, defaultPoints: -25 },
]

export const RENEG_NEVER_POINTS = 0
export const RENEG_EVENTUAL: Degrau[] = [
  { key: 'n1', label: 'Eventual · 1 renegociação', ateMeses: 1, defaultPoints: -1 },
  { key: 'n2', label: 'Eventual · 2 renegociações', ateMeses: 2, defaultPoints: -3 },
  { key: 'n3', label: 'Eventual · 3 renegociações', ateMeses: 3, defaultPoints: -5 },
  { key: 'n4p', label: 'Eventual · 4 renegociações ou mais', ateMeses: Infinity, defaultPoints: -10 },
]
export const RENEG_RECORRENTE: Degrau[] = [
  { key: 'm2', label: 'Recorrente · 2 meses seguidos', ateMeses: 2, defaultPoints: -15 },
  { key: 'm3', label: 'Recorrente · 3 meses seguidos', ateMeses: 3, defaultPoints: -20 },
  { key: 'm4p', label: 'Recorrente · 4 meses seguidos ou mais', ateMeses: Infinity, defaultPoints: -25 },
]

// Uma escada vira índices da config: `nunca` primeiro, depois eventual, depois
// recorrente — a ordem em que a tela mostra, do melhor para o pior.
const escadaIndices = (nunca: number, rotuloNunca: string, ev: Degrau[], rc: Degrau[]) => [
  { key: 'nunca', label: rotuloNunca, points: nunca },
  ...ev.map((d) => ({ key: `ev:${d.key}`, label: d.label, points: d.defaultPoints })),
  ...rc.map((d) => ({ key: `rc:${d.key}`, label: d.label, points: d.defaultPoints })),
]

const idx = (rows: [string, string, number][]) => rows.map(([key, label, points]) => ({ key, label, points }))

// Ordem de exibição dos indicadores no modal de configuração
export const FINANCIAL_INDICATOR_ORDER: FinancialIndicatorKey[] = [
  'overdueBills',
  'trustReleases',
  'renegotiations',
  'onTimePayments',
  'paymentMethod',
]

// Configuração padrão. As pontuações manuais são aplicadas por "presença"
// (quando o indicador aparece no contrato). Os índices de "Forma de Pagamento"
// começam vazios e são preenchidos dinamicamente em runtime a partir das
// formas de pagamento ATIVAS no banco (store.syncPaymentForms).
export const DEFAULT_FINANCIAL_CONFIG: FinancialEngineConfig = {
  indicators: {
    overdueBills: {
      key: 'overdueBills',
      label: 'Faturas Atrasadas',
      description: 'Faixa do PIOR atraso entre as faturas que venceram nos 12 meses até a carga, mês corrente incluído (no cancelado, até o cancelamento). Fatura paga: dias até o pagamento. Fatura ainda em aberto: dias até a data da carga (ou do cancelamento). Fatura renegociada não conta aqui (conta em Renegociações).',
      dynamic: false,
      mode: 'manual',
      points: 0,
      indices: LATE_RANGES.map((r) => ({ key: r.key, label: r.label, points: r.defaultPoints })),
      query: "SELECT max(coalesce(pago, data_ref) - vencimento) AS pior_atraso_dias\nFROM faturas do contrato (FAT, não renegociadas)\nWHERE vencimento nos 12 meses até a carga;\n-- pago = pagamento até a data de referência; em aberto conta até a data de referência",
    },
    trustReleases: {
      key: 'trustReleases',
      label: 'Liberações por Confiança',
      description: 'Desbloqueio por confiança nos 12 meses até a carga, contado uma vez por fatura (a fatura é a do último bloqueio antes do desbloqueio). Eventual: pelo número de desbloqueios. Recorrente (meses seguidos): pela maior sequência de meses seguidos. Desbloqueio de bloqueio indevido (conta já paga antes do bloqueio, falha de processo) não conta. Nunca usou = 0.',
      dynamic: false,
      mode: 'manual',
      points: 0,
      indices: escadaIndices(TRUST_NEVER_POINTS, 'Nunca usou', TRUST_EVENTUAL, TRUST_RECORRENTE),
      query: "SELECT count(distinct fatura_do_ultimo_bloqueio) FROM contract_events ce\nWHERE ce.contract_id = :contractId\n  AND ce.description IN (desbloqueio por telefone, tela de atendimento, Portal)\n  AND ce.date nos 12 meses até a carga\n  AND NOT (fatura paga antes do dia do bloqueio);",
    },
    renegotiations: {
      key: 'renegotiations',
      label: 'Renegociações',
      description: 'Acordos de renegociação feitos nos 12 meses até a carga, pela data do acordo, um evento por acordo. Eventual: pelo número de renegociações. Recorrente (meses seguidos): pela maior sequência de meses seguidos. A fatura renegociada sai de Faturas Atrasadas. Nunca solicitou = 0.',
      dynamic: false,
      mode: 'manual',
      points: 0,
      indices: escadaIndices(RENEG_NEVER_POINTS, 'Nunca solicitou', RENEG_EVENTUAL, RENEG_RECORRENTE),
      query: "SELECT count(distinct fr.id) FROM financial_renegotiations fr\nJOIN financial_renegotiation_titles rt ON rt.financial_renegotiation_id = fr.id AND rt.type = 0\nJOIN financial_receivable_titles frt ON frt.id = rt.financial_receivable_title_id\nWHERE frt.contract_id = :contractId\n  AND fr.date nos 12 meses até a carga;",
    },
    onTimePayments: {
      key: 'onTimePayments',
      label: 'Faturas em dia',
      description: 'Ponto positivo só para o contrato SEM NENHUM atraso nos 12 meses até a carga (nem pago nem em aberto): +10 se a maioria das faturas foi paga antes do vencimento, +5 se no próprio dia.',
      dynamic: false,
      mode: 'manual',
      points: 0,
      indices: idx(ON_TIME_INDICES),
      query: "SELECT count(*) FROM financial_receipt_titles frt2\nJOIN financial_receivable_titles frt ON frt.id = frt2.financial_receivable_title_id\nWHERE frt.contract_id = :contractId AND frt2.client_paid_date <= frt.expiration_date;",
    },
    paymentMethod: {
      key: 'paymentMethod',
      label: 'Forma de Pagamento',
      description: 'Pontuação por forma de pagamento (tipo de contrato): Pix automático 0, Mensal e-mail −1, Anual digital −3, Anual e-mail −5, Anual correio −10. As demais formas ("exceção") ficam em 0.',
      mode: 'manual',
      points: 0,
      indices: idx(PAYMENT_METHOD_INDICES),
      query: 'SELECT pf.title FROM contract_types pf JOIN contracts c ON c.contract_type_id = pf.id;',
    },
  },
}

// Clona a config padrão (evita mutação acidental do objeto exportado)
export function cloneDefaultFinancialConfig(): FinancialEngineConfig {
  return {
    indicators: Object.fromEntries(
      Object.entries(DEFAULT_FINANCIAL_CONFIG.indicators).map(([k, v]) => [
        k,
        { ...v, indices: v.indices ? v.indices.map((i) => ({ ...i })) : undefined },
      ]),
    ) as Record<FinancialIndicatorKey, FinancialIndicatorConfig>,
  }
}
