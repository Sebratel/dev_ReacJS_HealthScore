// ─────────────────────────────────────────────────────────────────────────
// Tabela de pesos das visitas improdutivas — Manutenção e Instalação
// (itens M6 e Instalação, decididos em 03/11/2026).
//
// Pontos (PMO, 26/12/2026, iguais na Manutenção e na Instalação): improdutiva
// pela empresa −5; pelo cliente −1 (antes: empresa −10 e cliente +3, a favor).
// Chuva e risco entram como empresa. O motivo vem como código no texto do
// relato da visita (MAN.*, INST.*, OPER.*). O técnico às vezes usa o código da
// outra área: vale o significado do código, e a área é a do protocolo
// (instalação ou manutenção).
//
// Conta 1 por visita (protocolo × dia) e código, inclusive em protocolo
// cancelado (proposta de 01/12/2026, decidida em 10/12/2026 — P13).
// No contrato (PMO, 27/12/2026, Manutenção e Instalação): uma improdutiva vale
// o ponto do código (empresa −5, cliente −1); duas ou mais, de qualquer causa,
// valem −5 no total (antes: soma com limite de −18). Visita com código de
// 0 ponto (2.015) não entra na contagem. Cada código pode ser ajustado na tela
// Configurar; os valores abaixo são os iniciais.
// ─────────────────────────────────────────────────────────────────────────

// 'processo' = improdutiva registrada sem código de motivo (2.015): fica
// visível, com 0 ponto, até o PMO decidir o peso.
export type ImprodCause = 'empresa' | 'cliente' | 'processo'

export interface ImprodCode {
  code: string
  motivo: string
  causa: ImprodCause
}

export const IMPROD_DEFAULT_POINTS: Record<ImprodCause, number> = { empresa: -5, cliente: -1, processo: 0 }
export const IMPROD_LIMITS = { min: -5, max: 0 }
/** Duas ou mais visitas improdutivas (com ponto) no contrato = −5 no total. */
export const IMPROD_MULTI = { minVisits: 2, points: -5 }

export const IMPROD_CODES: ImprodCode[] = [
  // Manutenção
  { code: 'MAN.001', motivo: 'Aguardando retorno infra', causa: 'empresa' },
  { code: 'MAN.002', motivo: 'Reagenda cliente (com visita)', causa: 'cliente' },
  { code: 'MAN.003', motivo: 'Reagenda cliente (sem visita)', causa: 'cliente' },
  { code: 'MAN.004', motivo: 'Reagenda por chuva (com visita)', causa: 'empresa' },
  { code: 'MAN.005', motivo: 'Reagenda por chuva (sem visita)', causa: 'empresa' },
  { code: 'MAN.006', motivo: 'Reagendado pelo técnico (com visita)', causa: 'empresa' },
  { code: 'MAN.007', motivo: 'Reagendado pelo técnico (sem visita)', causa: 'empresa' },
  { code: 'MAN.008', motivo: 'Cliente ausente/sem contato', causa: 'cliente' },
  { code: 'MAN.009', motivo: 'Cancela a pedido do cliente', causa: 'cliente' },
  { code: 'MAN.010', motivo: 'Pendência de endereço', causa: 'empresa' },
  { code: 'MAN.011', motivo: 'Inviabilidade no cliente', causa: 'cliente' },
  { code: 'MAN.012', motivo: 'Inviabilidade técnica', causa: 'empresa' },
  { code: 'MAN.013', motivo: 'Não foi para a caixa do técnico', causa: 'empresa' },
  // Instalação
  { code: 'INST.001', motivo: 'Inviabilidade infra cliente', causa: 'cliente' },
  { code: 'INST.002', motivo: 'Cliente cancela agenda (sem visita)', causa: 'cliente' },
  { code: 'INST.003', motivo: 'Cliente cancela agenda (com visita)', causa: 'cliente' },
  { code: 'INST.004', motivo: 'Reagenda por chuva (sem visita)', causa: 'empresa' },
  { code: 'INST.005', motivo: 'Reagenda por chuva (com visita)', causa: 'empresa' },
  { code: 'INST.006', motivo: 'Cliente solicita reagendamento', causa: 'cliente' },
  { code: 'INST.007', motivo: 'Erro do operacional (sem visita)', causa: 'empresa' },
  { code: 'INST.008', motivo: 'Erro comercial (sem visita)', causa: 'empresa' },
  { code: 'INST.009', motivo: 'Erro comercial (com visita)', causa: 'empresa' },
  { code: 'INST.010', motivo: 'Reagendado pelo técnico', causa: 'empresa' },
  { code: 'INST.011', motivo: 'Inviabilidade técnica', causa: 'empresa' },
  { code: 'INST.012', motivo: 'Inviável - cliente fora da área', causa: 'empresa' },
  { code: 'INST.013', motivo: 'Inviável - interna do cliente', causa: 'cliente' },
  { code: 'INST.014', motivo: 'Reagendado pelo técnico (sem visita)', causa: 'empresa' },
  { code: 'INST.015', motivo: 'Inviável - CTO sem porta livre', causa: 'empresa' },
  { code: 'INST.016', motivo: 'Responsável ausente/menor no local', causa: 'cliente' },
  { code: 'INST.017', motivo: 'Erro operacional', causa: 'empresa' },
  { code: 'INST.018', motivo: 'Pendência área de risco', causa: 'empresa' },
  { code: 'INST.019', motivo: 'SST - risco', causa: 'empresa' },
  { code: 'INST.020', motivo: 'Cliente solicita cancelar contratação', causa: 'cliente' },
  { code: 'INST.021', motivo: 'Acesso negado', causa: 'cliente' },
  // Códigos novos do catálogo do Voalle (cadastrados de 23/09 a 27/11/2026;
  // incluídos em 10/12/2026, ainda sem uso nos relatos)
  { code: 'INST.022', motivo: 'Cliente ausente/sem contato (instalação)', causa: 'cliente' },
  { code: 'INST.023', motivo: 'Inviabilidade: CTO em manutenção/massiva', causa: 'empresa' },
  { code: 'INST.024', motivo: 'Ponto extra desnecessário', causa: 'cliente' },
  { code: 'INST.025', motivo: 'Ponto extra em outra residência', causa: 'cliente' },
  { code: 'INST.026', motivo: 'Adequação predial', causa: 'cliente' },
  { code: 'INST.027', motivo: 'Cliente solicita reagendamento (sem visita)', causa: 'cliente' },
  // Operacional (as duas áreas)
  { code: 'OPER.001', motivo: 'Operacional não colocou na caixa do técnico', causa: 'empresa' },
  { code: 'OPER.002', motivo: 'Erro do backoffice (sem visita)', causa: 'empresa' },
  // Sem código de motivo (formulário de fechamento da instalação de fibra)
  { code: '2.015', motivo: 'Improdutiva sem código de motivo (fechamento de instalação)', causa: 'processo' },
  // Formulário de improdutiva da instalação por erro do backoffice (cadastrado em 17/10/2026)
  { code: '2.016', motivo: 'Erro do backoffice (fechamento de instalação)', causa: 'empresa' },
]

export interface ImprodIndex { key: string; label: string; points: number }

/** Índices da config (um por código), com os pontos iniciais por causa. */
export function improdIndices(): ImprodIndex[] {
  return IMPROD_CODES.map((c) => ({
    key: c.code,
    label: `${c.code} · ${c.motivo} (${c.causa})`,
    points: IMPROD_DEFAULT_POINTS[c.causa],
  }))
}

export interface ImprodFactor { label: string; points: number }

/**
 * Pontos das improdutivas de um contrato: uma visita vale o ponto do código;
 * duas ou mais (de qualquer causa, só as de código com ponto) valem
 * IMPROD_MULTI.points no total. Lado contra limitado a IMPROD_LIMITS.min e
 * lado a favor a IMPROD_LIMITS.max. Quando a regra corta, entra um fator de
 * ajuste para que a soma dos fatores bata com o total.
 */
export function scoreImprodutives(
  codes: Record<string, number> | undefined,
  indices: ImprodIndex[],
): { total: number; factors: ImprodFactor[] } {
  const factors: ImprodFactor[] = []
  let neg = 0
  let pos = 0
  let visits = 0
  for (const [code, n] of Object.entries(codes ?? {})) {
    if (!n) continue
    const idx = indices.find((i) => i.key === code)
    if (!idx || !idx.points) continue
    visits += n
    const pts = idx.points * n
    factors.push({ label: `Improdutiva: ${idx.label} ×${n}`, points: pts })
    if (pts < 0) neg += pts
    else pos += pts
  }
  if (visits >= IMPROD_MULTI.minVisits) {
    const raw = neg + pos
    if (raw !== IMPROD_MULTI.points) factors.push({ label: `Improdutivas: ${visits} visitas (2 ou mais) = ${IMPROD_MULTI.points}`, points: IMPROD_MULTI.points - raw })
    return { total: IMPROD_MULTI.points, factors }
  }
  const negC = Math.max(neg, IMPROD_LIMITS.min)
  const posC = Math.min(pos, IMPROD_LIMITS.max)
  if (negC !== neg) factors.push({ label: `Improdutivas: limite de ${IMPROD_LIMITS.min}`, points: negC - neg })
  if (posC !== pos) factors.push({ label: `Improdutivas: limite de +${IMPROD_LIMITS.max}`, points: posC - pos })
  return { total: negC + posC, factors }
}

/** "MAN.004 ×4, MAN.002 ×1" — para a tela. */
export function fmtImprodCodes(codes: Record<string, number> | undefined): string {
  const e = Object.entries(codes ?? {}).filter(([, n]) => n > 0)
  return e.length ? e.sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ×${n}`).join(', ') : '0'
}

export const totalImprod = (codes: Record<string, number> | undefined) =>
  Object.values(codes ?? {}).reduce((a, n) => a + (n || 0), 0)
