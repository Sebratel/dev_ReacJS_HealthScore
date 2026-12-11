// Rede — cruzamento da infraestrutura (Elleven) com as massivas (MariaDB).
//
// A chave é o CONTRATO. Antes (até 10/12/2026, RD1) a infraestrutura dos
// ativos vinha por cliente (pessoa) e cada contrato recebia a soma das
// massivas de todos os splitters de todos os contratos do cliente. Agora
// ativos e cancelados usam a mesma regra: cada contrato fica só com a
// infraestrutura e as massivas da própria autenticação.
//
// rows: linhas com contract_number, splitter_code, site, concentrator,
//   access_point, splitter, slot, pon (Q_NET_INFRA ou Q_NET_INFRA_CANCELLED).
// byContract: Map contract_number (texto) → contrato da carga.
// massiveBySplitter: Map splitter_code (texto) → { count, offline, overage }.
//
// Infra exibida: a primeira linha do contrato. Massivas: soma dos splitters
// distintos do PRÓPRIO contrato (um contrato com mais de uma autenticação
// pode ter mais de um splitter). Offline ponderado pela quantidade; atraso
// = média simples dos splitters com atraso — mesma conta de antes.

export function applyNetworkRows(rows, byContract, massiveBySplitter) {
  const acc = new Map()
  let withInfra = 0
  for (const r of rows) {
    const key = r.contract_number != null ? String(r.contract_number) : ''
    const c = key ? byContract.get(key) : undefined
    if (!c) continue
    let a = acc.get(key)
    if (!a) {
      a = { codes: new Set(), countSum: 0, offlineW: 0, overageSum: 0, overageN: 0 }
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
    const code = r.splitter_code != null ? String(r.splitter_code) : ''
    if (!code || a.codes.has(code)) continue
    const agg = massiveBySplitter.get(code)
    if (!agg) continue
    a.codes.add(code)
    a.countSum += agg.count
    a.offlineW += agg.offline * agg.count
    if (agg.overage > 0) { a.overageSum += agg.overage; a.overageN++ }
  }
  let withMassive = 0
  for (const [key, a] of acc) {
    const c = byContract.get(key)
    c.netMassiveCount = a.countSum
    c.netAvgOfflineMin = a.countSum > 0 ? Math.round(a.offlineW / a.countSum) : 0
    c.netAvgOverageMin = a.overageN > 0 ? Math.round(a.overageSum / a.overageN) : 0
    if (a.countSum > 0) withMassive++
  }
  return { withInfra, withMassive }
}
