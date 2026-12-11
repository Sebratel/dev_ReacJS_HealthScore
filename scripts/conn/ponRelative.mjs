// X1 — potência óptica relativa à PON.
//
// A régua de potência absoluta (opticalPower) pune o cliente que está numa PON
// longa ou carregada: se a PON inteira recebe −27 dBm, o −27 do cliente não é
// defeito dele. Aqui o cliente é comparado com os VIZINHOS da mesma PON
// (concentrador/OLT · slot · porta, do Elleven) e só fica pior quando recebe
// menos sinal que eles.
//
// Referência: mediana da potência dos vizinhos com leitura, SEM o próprio
// cliente (leave-one-out), para que o cliente ruim não puxe a própria régua.
// Com menos de PON_MIN_PEERS vizinhos com leitura, a comparação não vale e o
// cliente fica sem leitura (neutro).
//
// Só a base ativa: o AutoISP guarda a foto atual do enlace, então o
// cancelado não tem potência e a coorte não tem esse indicador.

export const PON_MIN_PEERS = 4

export function ponKeyOf(c) {
  const olt = (c.netConcentrator || '').trim()
  const slot = (c.netSlot ?? '').toString().trim()
  const pon = (c.netPon ?? '').toString().trim()
  if (!olt || !slot || !pon) return ''
  return `${olt} · ${slot}/${pon}`
}

const medianOfSorted = (s) => {
  const n = s.length
  if (!n) return null
  const m = n >> 1
  return n % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

// Mediana de `sorted` sem UMA ocorrência de `self` (que está dentro dele).
function medianWithout(sorted, self) {
  const i = sorted.indexOf(self)
  if (i < 0) return medianOfSorted(sorted)
  return medianOfSorted([...sorted.slice(0, i), ...sorted.slice(i + 1)])
}

// Preenche em cada cliente com potência e PON conhecidas:
//   connPonKey      — "OLT · slot/porta"
//   connPonPeers    — vizinhos com leitura (sem o próprio)
//   connPonMedianRx — mediana dos vizinhos (dBm)
//   connPonDeltaDb  — potência do cliente − mediana (negativo = pior que a PON)
// Devolve um resumo para o log da carga.
export function applyPonRelative(clients) {
  const byPon = new Map()
  for (const c of clients) {
    if (c.connRxPower == null) continue
    const key = ponKeyOf(c)
    if (!key) continue
    let arr = byPon.get(key)
    if (!arr) byPon.set(key, (arr = []))
    arr.push(c.connRxPower)
  }
  for (const arr of byPon.values()) arr.sort((a, b) => a - b)

  let compared = 0, fewPeers = 0
  for (const c of clients) {
    if (c.connRxPower == null) continue
    const key = ponKeyOf(c)
    if (!key) continue
    const arr = byPon.get(key)
    const peers = arr.length - 1
    c.connPonKey = key
    c.connPonPeers = peers
    if (peers < PON_MIN_PEERS) { fewPeers++; continue }
    const med = medianWithout(arr, c.connRxPower)
    c.connPonMedianRx = Math.round(med * 100) / 100
    c.connPonDeltaDb = Math.round((c.connRxPower - med) * 100) / 100
    compared++
  }
  return { pons: byPon.size, compared, fewPeers }
}
