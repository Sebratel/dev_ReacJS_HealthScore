// ─────────────────────────────────────────────────────────────────────────
// Financeiro — das linhas das consultas às faixas do contrato (FIN-01,
// revisão da PMO de 26/12/2026). Usado pela carga dos ATIVOS
// (fetch-clients.mjs) e pela coorte de CANCELADOS (queries/cohort.mjs), para
// a mesma régua valer nos dois — senão o lift da Pontuação Sugerida compara
// coisas diferentes.
//
// A janela (12 meses até a referência, mês corrente incluído) e o atraso de cada
// fatura já vêm calculados do SQL (Q_INV_DIAS, Q_TRUST_AGG, Q_RENEG_AGG e as
// gêmeas Q_COH_*). Aqui só se escolhe a faixa.
// ─────────────────────────────────────────────────────────────────────────
// Só módulos que rodam sob node puro (check-parity importa a coorte sem tsx):
// financialConfig.ts e recurrence.ts têm apenas `import type`. A engine
// (financialEngine.ts) usa alias '@/', então `lateKeyOf` é repetido aqui com a
// mesma regra — o teste financialJoin.test confere que as duas concordam.
import { eventKeyOf } from '../../src/features/financial-engine/recurrence.ts'
import {
  LATE_RANGES, TRUST_EVENTUAL, TRUST_RECORRENTE, RENEG_EVENTUAL, RENEG_RECORRENTE,
} from '../../src/features/financial-engine/financialConfig.ts'

export function lateKeyOf(dias) {
  if (dias == null || dias <= 0) return null
  return (LATE_RANGES.find((r) => dias <= r.maxDias) ?? LATE_RANGES[LATE_RANGES.length - 1]).key
}

const num = (v) => (v == null ? 0 : Number(v) || 0)
const RENEG_ESC = { eventual: RENEG_EVENTUAL, recorrente: RENEG_RECORRENTE }
const TRUST_ESC = { eventual: TRUST_EVENTUAL, recorrente: TRUST_RECORRENTE }

/**
 * Positivo das faturas em dia: só sem NENHUM atraso na janela e com fatura
 * paga sem atraso. Predominância decide; empate fica com "no dia".
 */
export function onTimeKeyOf({ worstLateDays, paidBefore, paidOnDay }) {
  if (worstLateDays != null && worstLateDays > 0) return null
  if (paidBefore + paidOnDay === 0) return null
  return paidBefore > paidOnDay ? 'ed_antes' : 'ed_no_dia'
}

/**
 * Preenche os campos fin* de cada contrato.
 * @param byContract Map(contractNumber → cliente)
 * @param rows { inv, trust, reneg } — linhas das três consultas
 */
export function applyFinancialRows(byContract, { inv = [], trust = [], reneg = [] }) {
  const get = (r) => byContract.get(String(r.contract_number))

  for (const r of inv) {
    const c = get(r); if (!c) continue
    const dias = r.pior_atraso_dias != null ? Number(r.pior_atraso_dias) : null
    c.finWorstLateDays = dias
    c.finWorstLateKey = lateKeyOf(dias)
    c.finOpenLateDays = r.pior_aberto_dias != null ? Number(r.pior_aberto_dias) : null
    c.finInvoices = num(r.faturas)
    c.finPaidBefore = num(r.pagas_antes)
    c.finPaidOnDay = num(r.pagas_no_dia)
    c.finOnTimeKey = onTimeKeyOf({ worstLateDays: dias, paidBefore: c.finPaidBefore, paidOnDay: c.finPaidOnDay })
  }
  for (const r of reneg) {
    const c = get(r); if (!c) continue
    const n = num(r.renegotiations)
    const rec = eventKeyOf(r.meses ?? [], n, RENEG_ESC)
    c.renegotiations = n
    c.finRenegKey = rec.key
    c.finRenegMeses = rec.meses
    c.finRenegSeq = rec.maiorSequencia
  }
  for (const r of trust) {
    const c = get(r); if (!c) continue
    const n = num(r.trust_releases)
    const rec = eventKeyOf(r.meses ?? [], n, TRUST_ESC)
    c.trustReleases = n
    c.finTrustKey = rec.key
    c.finTrustMeses = rec.meses
    c.finTrustSeq = rec.maiorSequencia
    c.finTrustFalhas = num(r.trust_falhas)
  }
  // Quem não apareceu nas consultas não teve o evento na janela: chave
  // explícita, para não ficar indistinguível de dado ausente.
  for (const c of byContract.values()) {
    if (c.finRenegKey === undefined) { c.finRenegKey = 'nunca'; c.renegotiations = 0 }
    if (c.finTrustKey === undefined) { c.finTrustKey = 'nunca'; c.trustReleases = 0 }
    if (c.finWorstLateKey === undefined) { c.finWorstLateKey = null; c.finOnTimeKey = null }
  }
  return byContract
}
