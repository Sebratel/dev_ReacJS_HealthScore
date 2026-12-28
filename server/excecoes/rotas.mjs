// /api/excecoes — leitura para quem já vê o Health Score; rodar e editar é da
// PMO (PMO_EMAILS) ou de admin.
import { Router } from 'express'
import { REGRAS, MODULOS, SEVERIDADES } from './catalogo.mjs'
import { ler, gravar } from './store.mjs'
import { rodarAnalise, situacao } from './servico.mjs'
import { MES_TESTE, hojeBrasilia, somaMes, mesValido, motivoRecusa } from './periodo.mjs'

export function ehPmo(user) {
  const lista = String(process.env.PMO_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  return user?.role === 'admin' || lista.includes(String(user?.email || '').toLowerCase())
}

const texto = (v, max = 500) => String(v ?? '').trim().slice(0, max)
const numero = (v) => (v === null || v === '' ? null : Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : undefined)

export function montarPainel(estado, mesPedido, hoje) {
  const atual = hoje.slice(0, 7)
  const meses = []
  for (let m = MES_TESTE; m <= atual; m = somaMes(m, 1)) meses.push(m)
  const mes = meses.includes(mesPedido) ? mesPedido : meses.at(-1) ?? MES_TESTE
  const registro = estado.meses[mes] ?? null
  return {
    mes,
    meses,
    podeRodar: motivoRecusa(mes, registro, hoje) === null,
    registro,
    evolucao: meses.map((m) => {
      const r = estado.meses[m]
      if (!r) return { mes: m, medido: false, teste: m === MES_TESTE }
      const porRegra = {}
      for (const id of Object.keys(r.regrasMedidas)) {
        const regra = REGRAS.find((x) => x.id === id)
        const casos = r.casos.filter((c) => c.regra === id)
        const baseN = (regra?.modulos ?? []).reduce((s, md) => s + (r.base?.[md] ?? 0), 0)
        // A taxa deixa fora o registro atrasado: ele é de outro mês.
        const doMes = casos.filter((c) => !c.atrasado).length
        porRegra[id] = { qtd: casos.length, taxa: baseN ? (doMes * 100) / baseN : null, versao: r.regrasMedidas[id] }
      }
      return { mes: m, medido: true, teste: r.teste, status: r.status, porRegra }
    }),
    regras: REGRAS.map((r) => ({
      id: r.id, nome: r.nome, criterio: r.criterio, campoData: r.campoData, modulos: r.modulos,
      ativa: true, severidade: r.severidade, area: r.area, acao: r.acao, meta: null,
      ...estado.regras[r.id],
      planos: estado.planos[r.id] ?? [],
    })),
    manuais: estado.manuais,
    modulos: MODULOS,
  }
}

export function rotasExcecoes(requireAuth) {
  const r = Router()
  const pmo = [requireAuth(), (req, res, next) => (ehPmo(req.user)
    ? next()
    : res.status(403).json({ error: 'Ação restrita à PMO.' }))]
  const salvar = (res, fn) => {
    try {
      const estado = ler()
      const erro = fn(estado)
      if (erro) return res.status(400).json({ error: erro })
      gravar(estado)
      res.json({ ok: true })
    } catch (e) {
      res.status(500).json({ error: e.message })
    }
  }

  r.get('/excecoes', requireAuth(), (req, res) => {
    try {
      const painel = montarPainel(ler(), req.query.mes, hojeBrasilia().data)
      res.json({ ...painel, pmo: ehPmo(req.user), ...situacao() })
    } catch (e) {
      res.status(500).json({ error: `Arquivo do painel ilegível: ${e.message}` })
    }
  })

  // A análise leva minutos: responde na hora e a tela consulta a situação.
  r.post('/excecoes/rodar', ...pmo, (req, res) => {
    const mes = String(req.body?.mes || '')
    const { emExecucao } = situacao()
    if (emExecucao) return res.status(409).json({ error: `Já há uma análise em andamento (${emExecucao}).` })
    const recusa = motivoRecusa(mes, ler().meses[mes], hojeBrasilia().data)
    if (recusa) return res.status(400).json({ error: recusa })
    rodarAnalise(mes, req.user.email).catch((e) => console.warn(`[excecoes] ${mes}: ${e.message}`))
    res.status(202).json({ ok: true })
  })

  r.put('/excecoes/regras/:id', ...pmo, (req, res) => salvar(res, (estado) => {
    if (!REGRAS.some((x) => x.id === req.params.id)) return 'Regra desconhecida.'
    const b = req.body || {}
    const nova = { ...estado.regras[req.params.id] }
    if (typeof b.ativa === 'boolean') nova.ativa = b.ativa
    if (SEVERIDADES.includes(b.severidade)) nova.severidade = b.severidade
    if (b.area !== undefined) nova.area = texto(b.area, 80)
    if (b.acao !== undefined) nova.acao = texto(b.acao)
    if (b.meta !== undefined) {
      const meta = numero(b.meta)
      if (meta === undefined) return 'Meta inválida.'
      nova.meta = meta
    }
    estado.regras[req.params.id] = nova
  }))

  r.post('/excecoes/regras/:id/planos', ...pmo, (req, res) => salvar(res, (estado) => {
    const existe = REGRAS.some((x) => x.id === req.params.id) || estado.manuais.some((x) => x.id === req.params.id)
    if (!existe) return 'Regra desconhecida.'
    const t = texto(req.body?.texto)
    if (!t) return 'Descreva a ação.'
    const data = /^\d{4}-\d{2}-\d{2}$/.test(req.body?.data) ? req.body.data : hojeBrasilia().data
    estado.planos[req.params.id] = [...(estado.planos[req.params.id] ?? []), { data, texto: t, autor: req.user.email }]
  }))

  r.post('/excecoes/manuais', ...pmo, (req, res) => salvar(res, (estado) => {
    const nome = texto(req.body?.nome, 160)
    if (!nome || !MODULOS[req.body?.modulo]) return 'Informe o tema e o módulo.'
    estado.manuais.push({ id: `MAN-${Date.now()}`, nome, modulo: req.body.modulo, quantidades: {} })
  }))

  r.put('/excecoes/manuais/:id', ...pmo, (req, res) => salvar(res, (estado) => {
    const tema = estado.manuais.find((x) => x.id === req.params.id)
    if (!tema) return 'Tema não encontrado.'
    const { mes } = req.body || {}
    const qtd = numero(req.body?.quantidade)
    if (!mesValido(mes) || qtd === undefined) return 'Informe mês e quantidade válidos.'
    if (qtd === null) delete tema.quantidades[mes]
    else tema.quantidades[mes] = Math.round(qtd)
  }))

  return r
}
