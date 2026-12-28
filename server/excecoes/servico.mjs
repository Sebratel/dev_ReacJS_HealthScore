// Executa a análise de um mês e cuida do agendamento (carga inicial de
// dezembro e fechamento no dia 2).
import { makePool } from '../../scripts/db.mjs'
import { assertReadOnly } from '../../scripts/queries/guard.mjs'
import { REGRAS } from './catalogo.mjs'
import { sqlImprodutivas, sqlPedidoMesmoDia, sqlBase } from './queries.mjs'
import { montarCasos, separarDoMes, marcarReincidencia, regraAtiva } from './analise.mjs'
import { ler, gravar } from './store.mjs'
import {
  MES_TESTE, hojeBrasilia, somaMes, inicioDoMes, statusDaRodada, motivoRecusa, pendencias,
} from './periodo.mjs'

export async function consultarVoalle(de, ate, mesDe, mesAte) {
  const pool = makePool({ connectionTimeoutMillis: 300000, statementTimeoutMillis: 600000 })
  const rodar = async (sql, params) => { assertReadOnly(sql); return (await pool.query(sql, params)).rows }
  try {
    // Em sequência: poupa o ERP e evita estourar o prazo por fila.
    const field = await rodar(sqlImprodutivas('field'), [de, ate])
    const installation = await rodar(sqlImprodutivas('installation'), [de, ate])
    const pedido = await rodar(sqlPedidoMesmoDia(), [de, ate])
    const baseField = await rodar(sqlBase('field'), [mesDe, mesAte])
    const baseInst = await rodar(sqlBase('installation'), [mesDe, mesAte])
    return { improdutivas: { field, installation }, pedido, base: { field: baseField[0].n, installation: baseInst[0].n } }
  } finally {
    await pool.end()
  }
}

let emExecucao = null
let ultimoErro = null

export const situacao = () => ({ emExecucao, ultimoErro })

export async function rodarAnalise(mes, por, { consultar = consultarVoalle, agora = new Date() } = {}) {
  const { data: hoje } = hojeBrasilia(agora)
  if (emExecucao) throw new Error(`Já há uma análise em andamento (${emExecucao}).`)
  const recusa = motivoRecusa(mes, ler().meses[mes], hoje)
  if (recusa) throw new Error(recusa)
  emExecucao = mes
  try {
    // Para achar registro atrasado, a consulta começa no 1º mês oficial fechado.
    const fechados = Object.entries(ler().meses)
      .filter(([m, r]) => m < mes && m !== MES_TESTE && r.status === 'fechado').map(([m]) => m).sort()
    const de = inicioDoMes(fechados[0] ?? mes)
    const ate = inicioDoMes(somaMes(mes, 1))
    const linhas = await consultar(de, ate, inicioDoMes(mes), ate)

    // Relê depois da consulta: a PMO pode ter editado regra ou plano nesse meio tempo.
    const estado = ler()
    const anteriores = Object.entries(estado.meses).filter(([m]) => m < mes).flatMap(([, r]) => r.casos)
    const casos = marcarReincidencia(separarDoMes(montarCasos(linhas, estado.regras), mes, estado.meses), anteriores)
    estado.meses[mes] = {
      mes, teste: mes === MES_TESTE, status: statusDaRodada(mes, hoje),
      geradoEm: agora.toISOString(), geradoPor: por,
      regrasMedidas: Object.fromEntries(REGRAS.filter((r) => regraAtiva(r, estado.regras)).map((r) => [r.id, r.versao])),
      base: linhas.base, casos,
    }
    gravar(estado)
    ultimoErro = null
    return estado.meses[mes]
  } catch (e) {
    ultimoErro = { mes, mensagem: e.message, em: agora.toISOString() }
    throw e
  } finally {
    emExecucao = null
  }
}

export async function cumprirPendencias(opts = {}) {
  for (const mes of pendencias(ler().meses, hojeBrasilia(opts.agora))) {
    try {
      const r = await rodarAnalise(mes, 'automático', opts)
      console.log(`[excecoes] ${mes}: ${r.casos.length} casos (${r.status})`)
    } catch (e) {
      console.warn(`[excecoes] ${mes} não rodou: ${e.message} — tenta de novo em 1 h.`)
      return
    }
  }
}

/** Ao subir a API e de hora em hora. Sem banco configurado, só avisa na tela. */
export function agendar() {
  if (String(process.env.EXCECOES_AUTO ?? 'on').toLowerCase() === 'off') return
  const tentar = () => cumprirPendencias().catch((e) => console.warn(`[excecoes] ${e.message}`))
  setTimeout(tentar, 5000).unref()
  setInterval(tentar, 3600000).unref()
}
