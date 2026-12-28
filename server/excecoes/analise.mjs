// Lógica pura do Painel de Exceções: linhas do banco → casos, registro
// atrasado, reincidência e montagem do mês. Sem banco e sem arquivo.
import { REGRAS, reprova } from './catalogo.mjs'
import { MES_TESTE } from './periodo.mjs'
import { isCorpInsignia, clientSegmentOf } from '../../src/utils/segmentation.ts'

const br = (iso) => iso.split('-').reverse().join('/')

function base(linha, regra, modulo, config, evidencia, sufixo) {
  const proto = linha.protocolo || String(linha.assignment_id)
  return {
    chave: [regra.id, modulo, proto, linha.contrato || '', ...sufixo].join('|'),
    regra: regra.id, modulo,
    contrato: linha.contrato || '', cliente: linha.cliente || '', protocolo: proto,
    data: linha.data_fato, evidencia,
    severidade: config[regra.id]?.severidade ?? regra.severidade,
    area: config[regra.id]?.area ?? regra.area,
    acao: config[regra.id]?.acao ?? regra.acao,
    equipe: linha.equipe || '', cidade: linha.cidade || '',
    empresa: isCorpInsignia(linha.insignia_id) ? 'Sebratel Empresas' : 'Sebratel',
    segmento: clientSegmentOf(!!linha.tem_internet, !!linha.tem_telefonia) || '',
  }
}

export const regraAtiva = (regra, config) => config[regra.id]?.ativa !== false

/** `linhas` = { improdutivas: { field, installation }, pedido } */
export function montarCasos(linhas, config = {}) {
  const casos = new Map()
  for (const regra of REGRAS) {
    if (!regraAtiva(regra, config)) continue
    if (regra.tipo === 'pedido') {
      for (const l of linhas.pedido ?? []) {
        const c = base(l, regra, 'field', config,
          `Marcado "Pedido do Cliente"; aberto em ${l.aberto_em} e agendado para ${l.agendado_para}.`, [])
        casos.set(c.chave, c)
      }
      continue
    }
    for (const modulo of regra.modulos) {
      for (const l of linhas.improdutivas?.[modulo] ?? []) {
        if (!reprova(regra, modulo, l.codigo)) continue
        const c = base(l, regra, modulo, config, `Relato de ${br(l.data_fato)} com código ${l.codigo}.`, [l.data_fato, l.codigo])
        casos.set(c.chave, c)
      }
    }
  }
  return [...casos.values()]
}

/**
 * Separa os casos do mês dos registrados com atraso: data de um mês oficial já
 * fechado, regra medida nele e caso que não está em nenhum mês guardado.
 */
export function separarDoMes(casos, mes, meses) {
  const conhecidos = new Set()
  for (const [m, r] of Object.entries(meses)) if (m !== mes) for (const c of r.casos) conhecidos.add(c.chave)
  const out = []
  for (const c of casos) {
    const m = c.data.slice(0, 7)
    if (m === mes) { out.push(c); continue }
    const r = meses[m]
    if (m < mes && m !== MES_TESTE && r?.status === 'fechado' && r.regrasMedidas[c.regra] != null && !conhecidos.has(c.chave)) {
      out.push({ ...c, atrasado: true })
    }
  }
  return out
}

/** Reincidente: mesmo contrato e regra em outra ocorrência nos 90 dias anteriores. */
export function marcarReincidencia(casos, anteriores) {
  const hist = new Map()
  for (const c of [...anteriores, ...casos]) {
    if (!c.contrato) continue
    const k = `${c.regra}|${c.contrato}`
    if (!hist.has(k)) hist.set(k, new Map())
    hist.get(k).set(c.chave, c.data)
  }
  const dias = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000
  return casos.map((c) => {
    const outros = [...(hist.get(`${c.regra}|${c.contrato}`) ?? [])]
    const reincidente = outros.some(([chave, data]) => {
      if (chave === c.chave) return false
      const d = dias(data, c.data)
      return d > 0 ? d <= 90 : d === 0 && chave < c.chave
    })
    return { ...c, reincidente }
  })
}
