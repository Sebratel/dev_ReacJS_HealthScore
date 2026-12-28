// Rede — cruzamento da infraestrutura (Elleven) com as massivas (MariaDB).
//
// A chave é o CONTRATO (RD1, 10/12/2026): ativos e cancelados usam a mesma
// regra, cada contrato fica só com a infraestrutura e as massivas da própria
// autenticação.
//
// Janela de 12 meses (26/12/2026, PMO): as massivas contam só nos 12 meses do
// calendário que terminam no mês de referência — o mês da carga para o ativo
// e o mês do cancelamento para o cancelado. O mês de referência entra inteiro.
//
// rows: linhas com contract_number, splitter_code, site, concentrator,
//   access_point, splitter, slot, pon, auth_id (Q_NET_INFRA ou
//   Q_NET_INFRA_CANCELLED).
// byContract: Map contract_number (texto) → contrato da carga.
// massiveBySplitter: Map splitter_code (texto) → Map 'AAAA-MM' →
//   { count, offlineSum, overageSum, overageN } (Q_MARIA_SPLITTER).
// refYmOf: (contrato) → 'AAAA-MM' do mês de referência.
//
// Saída no contrato:
//   netMassiveMonths — 12 posições, [0] = mês de referência, [11] = 11 meses
//     antes; quantidade de massivas de cada mês (base da tabela de eventos).
//   netMassiveRefYm  — mês de referência ('AAAA-MM').
//   netMassiveCovered — janela com histórico suficiente para entrar no lift.
//   netMassiveCount  — total da janela.
//   netAvgOfflineMin — tempo médio fora do ar das massivas da janela.
//   netAvgOverageMin — atraso médio das massivas da janela que estouraram o
//     prazo (as no prazo não entram na média; sem atraso = 0).
// Contrato com mais de uma autenticação soma os splitters distintos dele.

export const MASSIVE_WINDOW_MONTHS = 12

export function ymShift(ym, delta) {
  const [y, m] = ym.split('-').map(Number)
  const t = y * 12 + (m - 1) + delta
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`
}

export function ymOfDate(value) {
  if (!value) return ''
  const s = String(value)
  return /^\d{4}-\d{2}/.test(s) ? s.slice(0, 7) : ''
}

export function windowMonths(refYm, n = MASSIVE_WINDOW_MONTHS) {
  return Array.from({ length: n }, (_, i) => ymShift(refYm, -i))
}

// Cobertura: meses da janela com histórico de massivas (a partir de firstYm,
// 1º mês do DB_Massives). Serve para o lift: o cancelado só entra se a janela
// dele cobre pelo menos (cobertura dos ativos − LIFT_TOLERANCE_MONTHS) meses.
// Sem isso, quem cancelou antes de existir registro cai em "Nenhuma massiva".
export const LIFT_TOLERANCE_MONTHS = 1

export function coveredMonths(refYm, firstYm) {
  if (!refYm || !firstYm) return 0
  return windowMonths(refYm).filter((ym) => ym >= firstYm).length
}

export function applyNetworkRows(rows, byContract, massiveBySplitter, refYmOf, opts = {}) {
  const { firstYm = '', minCovered = 0 } = opts
  const acc = new Map()
  let withInfra = 0
  for (const r of rows) {
    const key = r.contract_number != null ? String(r.contract_number) : ''
    const c = key ? byContract.get(key) : undefined
    if (!c) continue
    let a = acc.get(key)
    if (!a) {
      a = { codes: new Set(), auths: new Set() }
      acc.set(key, a)
      c.netSite = r.site?.trim() || ''
      c.netConcentrator = r.concentrator?.trim() || ''
      c.netAccessPoint = r.access_point?.trim() || ''
      c.netSplitter = r.splitter?.trim() || ''
      c.netSplitterCode = r.splitter_code != null ? String(r.splitter_code) : ''
      c.netSlot = r.slot != null ? String(r.slot) : ''
      c.netPon = r.pon != null ? String(r.pon) : ''
      if (c.netSite) withInfra++
    }
    // Conexões (autenticações) distintas do contrato: mais de uma = a Conexão
    // não pontua (ver connectionEngine.isMultiConnection).
    if (r.auth_id != null) {
      a.auths.add(String(r.auth_id))
      c.netConnections = a.auths.size
    }
    const code = r.splitter_code != null ? String(r.splitter_code) : ''
    if (code && massiveBySplitter.has(code)) a.codes.add(code)
  }
  let withMassive = 0
  for (const [key, a] of acc) {
    const c = byContract.get(key)
    const refYm = refYmOf(c)
    const months = refYm ? windowMonths(refYm) : []
    const counts = months.map(() => 0)
    let offlineSum = 0, overageSum = 0, overageN = 0
    for (const code of a.codes) {
      const byMonth = massiveBySplitter.get(code)
      months.forEach((ym, i) => {
        const m = byMonth.get(ym)
        if (!m) return
        counts[i] += m.count
        offlineSum += m.offlineSum
        overageSum += m.overageSum
        overageN += m.overageN
      })
    }
    const total = counts.reduce((x, y) => x + y, 0)
    c.netMassiveMonths = counts
    c.netMassiveRefYm = refYm
    // Sem firstYm (sem histórico), não há corte.
    c.netMassiveCovered = !firstYm || coveredMonths(refYm, firstYm) >= minCovered
    c.netMassiveCount = total
    c.netAvgOfflineMin = total > 0 ? Math.round(offlineSum / total) : 0
    c.netAvgOverageMin = overageN > 0 ? Math.round(overageSum / overageN) : 0
    if (total > 0) withMassive++
  }
  return { withInfra, withMassive }
}
