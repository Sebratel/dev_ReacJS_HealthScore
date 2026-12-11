// ─────────────────────────────────────────────────────────────────────────
// A1 do uMov (envio do pedido pelo vendedor externo) — item M8, 06/11/2026.
//
// Fonte: Data Hub (API pública), dois conjuntos:
//   umovme-ciclos-bko  uma linha por ciclo de envio/devolução/reenvio
//   umuvme-sls-bko     uma linha por envio (a grafia com erro é a do slug)
// O token vai no cabeçalho X-Api-Token (o Data Hub recusa ?token= na URL) e
// fica só no .env: DATAHUB_TOKEN. Sem token, ou se a API falhar, o trecho
// Venda → cadastro fica neutro (sem pontos) e a carga segue.
//
// As regras do cruzamento uMov ↔ Voalle são as do dashboard comercial
// (server/src/model/slaBko.js, projeto SLA BKO), validadas pela área:
//   1. chave = CPF/CNPJ só dígitos (com zeros à esquerda); CPF vazio não casa;
//   2. ciclo = o de primeiro_input mais recente que não passa do cadastro;
//   3. ciclo cuja última movimentação ficou > 30 dias antes do cadastro é de
//      outra venda → sem A1;
//   4. último envio do ciclo reprovado e sem reenvio → sem A1;
//   5. um pedido gera uma venda: o ciclo fica com a 1ª venda cadastrada; outra
//      venda do mesmo CPF > 24 h depois fica sem A1;
//   6. A1 = último envio do CPF entre o 1º envio do ciclo e o cadastro.
// ─────────────────────────────────────────────────────────────────────────
import { normalizarData, horasCorridas } from './horasUteis.mjs'

const DIAS_CICLO_VALIDO = 30
const HORAS_REUSO_CICLO = 24
const PAGINA = 5000

const txt = (v) => (v === null || v === undefined ? '' : String(v).trim())
const dt = (v) => normalizarData(txt(v))
const ehTeste = (s) => /teste/i.test(txt(s))
const inteiro = (v) => (Number.isFinite(Number(v)) && txt(v) !== '' ? Math.round(Number(v)) : null)

/** CPF/CNPJ só com dígitos, com os zeros à esquerda que um campo numérico perderia. */
export function normalizarCpf(v) {
  const d = txt(v).replace(/\D/g, '')
  if (!d) return null
  if (d.length <= 11) return d.padStart(11, '0')
  if (d.length <= 14) return d.padStart(14, '0')
  return d
}

/** Todas as linhas de um conjunto do Data Hub, paginando. */
export async function fetchDataset(slug, { token, baseUrl, fetchImpl = fetch } = {}) {
  const base = (baseUrl || 'https://data-hub.sebratel.net.br/api/public/v1').replace(/\/$/, '')
  const rows = []
  for (let offset = 0; ; offset += PAGINA) {
    const url = `${base}/datasets/${slug}/rows?limit=${PAGINA}&offset=${offset}`
    const res = await fetchImpl(url, { headers: { 'X-Api-Token': token }, signal: AbortSignal.timeout(120000) })
    if (!res.ok) throw new Error(`Data Hub ${slug}: HTTP ${res.status}`)
    const body = await res.json()
    const page = Array.isArray(body?.rows) ? body.rows : []
    rows.push(...page)
    const total = Number(body?.total)
    if (page.length < PAGINA || (Number.isFinite(total) && rows.length >= total)) break
  }
  return rows
}

/** Índice do uMov a partir das linhas cruas dos dois conjuntos. */
export function buildUmovIndex(tarefasRows, ciclosRows) {
  const tarefasPorId = new Map()
  const envioPorCpf = new Map()
  for (const r of tarefasRows) {
    if (ehTeste(r.vendedor)) continue
    // ultimo_envio é o horário que o BKO vê na tela; data_hora fica de reserva
    const envio = dt(r.ultimo_envio) || dt(r.data_hora)
    if (!envio) continue
    const analise = dt(r.aprovado_em)
    const t = {
      id: inteiro(r.id_tarefa),
      envio,
      cpf: normalizarCpf(r.cpf_cnpj),
      reprovado: Boolean(analise) && Boolean(txt(r.motivo_reprovacao)),
    }
    if (t.id) tarefasPorId.set(t.id, t)
    if (t.cpf) {
      if (!envioPorCpf.has(t.cpf)) envioPorCpf.set(t.cpf, [])
      envioPorCpf.get(t.cpf).push(t)
    }
  }
  const ciclosPorCpf = new Map()
  for (const r of ciclosRows) {
    // mesma limpeza do Power BI: dado de teste e ciclo sem nome de cliente
    if (ehTeste(r.vendedor_primeiro_envio) || !txt(r.nome_cliente)) continue
    const c = {
      id: txt(r.id_ciclo),
      cpf: normalizarCpf(r.cpf_cnpj_norm),
      tarefaUltimo: inteiro(r.tarefa_ultimo_envio),
      primeiroInput: dt(r.primeiro_input),
      ultimoInput: dt(r.ultimo_input),
      ultimaAnalise: dt(r.ultima_analise),
    }
    if (!c.cpf || !c.primeiroInput) continue
    if (!ciclosPorCpf.has(c.cpf)) ciclosPorCpf.set(c.cpf, [])
    ciclosPorCpf.get(c.cpf).push(c)
  }
  for (const l of ciclosPorCpf.values()) l.sort((a, b) => a.primeiroInput.localeCompare(b.primeiroInput))
  return { tarefasPorId, envioPorCpf, ciclosPorCpf, ciclos: [...ciclosPorCpf.values()].reduce((n, l) => n + l.length, 0) }
}

/** Ciclo mais recente com primeiro_input ≤ cadastro (lista ordenada por primeiro_input). */
function escolherCiclo(lista, criadoEm) {
  let achado = null
  for (const c of lista) {
    if (c.primeiroInput > criadoEm) break
    achado = c
  }
  return achado
}

const ultimaAtividade = (c) => c.ultimaAnalise || c.ultimoInput || c.primeiroInput
const cicloAntigo = (c, criadoEm) => (horasCorridas(ultimaAtividade(c), criadoEm) ?? 0) / 24 > DIAS_CICLO_VALIDO

function ultimoEnvioAteCadastro(ciclo, criadoEm, tarefasDoCpf) {
  let achada = null
  for (const t of tarefasDoCpf || []) {
    if (t.envio < ciclo.primeiroInput || t.envio > criadoEm) continue
    if (!achada || t.envio > achada.envio) achada = t
  }
  if (achada) return achada.envio
  return ciclo.ultimoInput && ciclo.ultimoInput <= criadoEm ? ciclo.ultimoInput : ciclo.primeiroInput
}

/**
 * Cruzador com memória (regra 5: um pedido gera uma venda). As vendas têm de
 * ser apresentadas em ordem de cadastro — o ciclo fica com a mais antiga.
 * Como no dashboard comercial, a venda interna também "usa" o ciclo, mas só a
 * externa recebe A1.
 */
export function createUmovMatcher(index) {
  const cicloUsado = new Map()
  return function a1Da({ cpf, criadoEm, externo }) {
    const chave = normalizarCpf(cpf)
    if (!chave) return { a1: null, motivo: 'sem CPF no Voalle' }
    const lista = index.ciclosPorCpf.get(chave)
    if (!lista) return { a1: null, motivo: 'CPF não encontrado no uMov' }
    const cand = escolherCiclo(lista, criadoEm)
    if (!cand) return { a1: null, motivo: 'envio no uMov só depois do cadastro' }
    const antigo = cicloAntigo(cand, criadoEm)
    const reprovado = externo && Boolean(cand.tarefaUltimo) && index.tarefasPorId.get(cand.tarefaUltimo)?.reprovado === true
    const uso = cicloUsado.get(cand.id)
    const jaUsado = Boolean(uso) && (horasCorridas(uso, criadoEm) ?? 0) > HORAS_REUSO_CICLO
    const valido = !antigo && !reprovado && !jaUsado
    if (valido && !uso) cicloUsado.set(cand.id, criadoEm)
    if (!externo) return { a1: null, motivo: null }
    if (antigo) return { a1: null, motivo: 'envio no uMov antigo, de outra venda' }
    if (reprovado) return { a1: null, motivo: 'pedido no uMov reprovado, sem reenvio' }
    if (jaUsado) return { a1: null, motivo: 'envio no uMov já gerou outra venda' }
    return { a1: ultimoEnvioAteCadastro(cand, criadoEm, index.envioPorCpf.get(chave)), motivo: null }
  }
}

/**
 * Carrega o índice do uMov do Data Hub (com cache por execução). `null` sem
 * token ou se a API falhar — quem chama trata como "sem dado" (neutro).
 */
let cache = null
export function loadUmovIndex({ env = process.env, fetchImpl } = {}) {
  if (cache) return cache
  const token = txt(env.DATAHUB_TOKEN)
  if (!token) {
    console.warn('  uMov (M8): DATAHUB_TOKEN ausente no .env — Venda → cadastro fica neutro')
    cache = Promise.resolve(null)
    return cache
  }
  const opts = { token, baseUrl: env.DATAHUB_URL, fetchImpl }
  const t0 = Date.now()
  cache = Promise.all([fetchDataset('umuvme-sls-bko', opts), fetchDataset('umovme-ciclos-bko', opts)])
    .then(([tarefas, ciclos]) => {
      const idx = buildUmovIndex(tarefas, ciclos)
      console.log(`  uMov (M8): ${tarefas.length} envios e ${ciclos.length} ciclos em ${((Date.now() - t0) / 1000).toFixed(0)}s`)
      return idx
    })
    .catch((e) => {
      console.warn(`  uMov (M8): falhou — ${e.message} (Venda → cadastro fica neutro)`)
      return null
    })
  return cache
}
export function _resetUmovCache() { cache = null }
