// ─────────────────────────────────────────────────────────────────────────
// CSAT da URA (relatório 107 da Native) ligado ao CONTRATO.
//
// A pesquisa não traz contrato. Das três chaves da tabela, duas não servem:
//   • num_cpf      está 100% VAZIO no 107 (0 de 7.568 em 21/12/2026);
//   • num_protocolo está 100% preenchido, mas é o id interno da ligação na
//     Native (17 dígitos derivados de epoch), NÃO o protocolo do Voalle —
//     juntar por ele casa com nada e não dá erro.
// Sobra o telefone, que casa 43,8% (1.805 de 4.125) e alcança 1.986 contratos.
//
// O cruzamento mora AQUI, no ETL, e não no backend, porque o snapshot não tem
// telefone de propósito (STRIP_FIELDS em fetch-clients.mjs). Daqui sai só
// "qual foi a última nota e quando" — nenhum dado pessoal entra no snapshot.
// ─────────────────────────────────────────────────────────────────────────

/**
 * DDD + 8 dígitos finais — a MESMA regra do SQL de `Q_MARIA_CSAT`.
 *
 * As duas precisam andar juntas: se divergirem, o casamento cai para zero em
 * silêncio e o CSAT só "não aparece" na tela. Há um teste que compara as duas.
 *
 * Por que não os 10 últimos dígitos: um lado guarda o 9 do celular e o outro
 * nem sempre, e isso derrubava o casamento de 43,8% para 38,4%.
 */
export function normalizarTelefone(v) {
  const d = String(v ?? '').replace(/\D/g, '')
  if (d.length < 10) return null
  const semDdi = (d.length === 12 || d.length === 13) && d.startsWith('55') ? d.slice(2) : d
  if (semDdi.length < 10) return null
  return semDdi.slice(0, 2) + semDdi.slice(-8)
}

const iso = (v) => {
  if (!v) return null
  const d = v instanceof Date ? v : new Date(v)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/**
 * Escreve os campos de CSAT em cada contrato, a partir das linhas de
 * `Q_MARIA_CSAT` (uma por telefone). Muta `clients` e devolve um resumo.
 *
 * Um telefone pode pertencer a mais de um contrato (1,19 em média): a casa tem
 * dois contratos, a ligação foi sobre um só, e não há como saber qual. A nota
 * entra nos dois e `csatTelefoneCompartilhado` marca o caso, para a tela poder
 * dizer. Descartar seria pior: perderia 19% de uma amostra que já é pequena.
 */
export function aplicarCsat(clients, rows) {
  const porTelefone = new Map()
  for (const r of rows || []) {
    const tel = String(r.telefone ?? '').trim()
    if (!tel) continue
    porTelefone.set(tel, {
      ultimaNota: r.ultima_nota != null ? Number(r.ultima_nota) : null,
      ultimaEm: iso(r.ultima_em),
      respostas: Number(r.respostas) || 0,
      detratoras: Number(r.detratoras) || 0,
    })
  }

  // Quantos contratos dividem cada telefone (para marcar a ambiguidade).
  const contratosPorTelefone = new Map()
  for (const c of clients) {
    const tel = normalizarTelefone(c.phone)
    if (!tel) continue
    contratosPorTelefone.set(tel, (contratosPorTelefone.get(tel) || 0) + 1)
  }

  let comCsat = 0, detratores = 0, compartilhados = 0
  for (const c of clients) {
    c.csatUltimaNota = null
    c.csatUltimaEm = null
    c.csatRespostas = 0
    c.csatDetratoras = 0
    c.csatTelefoneCompartilhado = false

    const tel = normalizarTelefone(c.phone)
    const hit = tel ? porTelefone.get(tel) : null
    if (!hit) continue
    c.csatUltimaNota = hit.ultimaNota
    c.csatUltimaEm = hit.ultimaEm
    c.csatRespostas = hit.respostas
    c.csatDetratoras = hit.detratoras
    c.csatTelefoneCompartilhado = (contratosPorTelefone.get(tel) || 0) > 1
    comCsat++
    if (hit.ultimaNota != null && hit.ultimaNota <= 2) detratores++
    if (c.csatTelefoneCompartilhado) compartilhados++
  }
  return { telefonesNoCsat: porTelefone.size, comCsat, detratores, compartilhados }
}
