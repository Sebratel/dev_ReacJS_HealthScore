import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Download, Loader2, Play } from 'lucide-react'
import { Card, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { cn } from '@/utils/cn'
import { buscarPainel, rodarAnalise, type Caso, type Painel } from './exceptionsApi'
import { contar, dataBR, montarCsv, nomeMes, NOME_SEVERIDADE } from './exceptionsUtils'
import { CAMPO, EvolutionTable } from './EvolutionTable'

const POR_PAGINA = 25
const FILTROS = [
  ['modulo', 'Módulo'], ['regra', 'Regra'], ['severidade', 'Severidade'], ['cidade', 'Cidade'],
  ['equipe', 'Equipe'], ['area', 'Área'], ['empresa', 'Empresa'], ['segmento', 'Segmento'],
] as const
type Filtro = (typeof FILTROS)[number][0]

function Resumo({ titulo, itens }: { titulo: string; itens: [string, number][] }) {
  return (
    <Card>
      <CardHeader title={titulo} />
      <div className="p-3 space-y-1 max-h-52 overflow-y-auto scrollbar-thin">
        {itens.length === 0 && <p className="text-xs text-on-surface-variant">Sem casos.</p>}
        {itens.map(([nome, n]) => (
          <div key={nome} className="flex justify-between gap-3 text-xs">
            <span className="text-on-surface/85 truncate" title={nome}>{nome}</span>
            <span className="font-mono text-on-surface">{n}</span>
          </div>
        ))}
      </div>
    </Card>
  )
}

export default function ExceptionsPage() {
  const [painel, setPainel] = useState<Painel | null>(null)
  const [mes, setMes] = useState('')
  const [erro, setErro] = useState('')
  const [filtros, setFiltros] = useState<Partial<Record<Filtro, string>>>({})
  const [busca, setBusca] = useState('')
  const [pagina, setPagina] = useState(0)

  const carregar = useCallback(async () => {
    try { setPainel(await buscarPainel(mes)); setErro('') } catch (e) { setErro((e as Error).message) }
  }, [mes])
  useEffect(() => { carregar() }, [carregar])
  // Enquanto a análise roda, consulta a cada 5 s.
  useEffect(() => {
    if (!painel?.emExecucao) return
    const t = setInterval(carregar, 5000)
    return () => clearInterval(t)
  }, [painel?.emExecucao, carregar])
  useEffect(() => { setPagina(0) }, [filtros, busca, mes])

  const executar = async (fn: () => Promise<unknown>) => {
    try { await fn(); await carregar(); return true } catch (e) { setErro((e as Error).message); return false }
  }

  const nomeRegra = useCallback((id: string) => painel?.regras.find((r) => r.id === id)?.nome ?? id, [painel])
  const rotulo = useCallback((campo: Filtro, c: Caso) => {
    if (campo === 'modulo') return painel?.modulos[c.modulo] ?? c.modulo
    if (campo === 'regra') return nomeRegra(c.regra)
    if (campo === 'severidade') return NOME_SEVERIDADE[c.severidade]
    return c[campo]
  }, [painel, nomeRegra])

  const casos = painel?.registro?.casos ?? []
  const visiveis = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return casos.filter((c) => FILTROS.every(([k]) => !filtros[k] || rotulo(k, c) === filtros[k])
      && (!q || `${c.contrato} ${c.cliente} ${c.protocolo}`.toLowerCase().includes(q)))
  }, [casos, filtros, busca, rotulo])

  if (!painel) {
    return <p className="text-sm text-on-surface-variant">{erro || 'Carregando o painel…'}</p>
  }
  const { registro } = painel
  const paginas = Math.max(1, Math.ceil(visiveis.length / POR_PAGINA))
  const situacao = !registro ? 'Sem análise' : registro.teste ? `Teste · ${registro.status}` : registro.status === 'fechado' ? 'Fechado' : 'Parcial'

  const exportar = () => {
    const url = URL.createObjectURL(new Blob([montarCsv(visiveis, painel.regras, painel.modulos)], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `excecoes-${painel.mes}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-on-surface">Painel de Exceções</h1>
          <p className="text-xs text-on-surface-variant">
            Falhas de processo. Não altera notas do Health Score.
            {registro && ` Última análise: ${new Date(registro.geradoEm).toLocaleString('pt-BR')} (${registro.geradoPor}).`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-primary/15 text-primary-strong">{situacao}</span>
          <select className={CAMPO} value={painel.mes} onChange={(e) => setMes(e.target.value)}>
            {painel.meses.map((m) => <option key={m} value={m}>{nomeMes(m)}</option>)}
          </select>
          {painel.pmo && (
            <Button disabled={!painel.podeRodar || !!painel.emExecucao} onClick={() => executar(() => rodarAnalise(painel.mes))}
              icon={painel.emExecucao ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}>
              {painel.emExecucao ? 'Analisando…' : 'Rodar análise'}
            </Button>
          )}
        </div>
      </div>

      {(erro || painel.ultimoErro) && (
        <p className="flex items-center gap-2 text-xs text-risk-critical">
          <AlertTriangle size={14} />
          {erro || `A análise de ${nomeMes(painel.ultimoErro!.mes)} falhou: ${painel.ultimoErro!.mensagem}`}
        </p>
      )}
      {!registro && (
        <p className="text-sm text-on-surface-variant">
          {painel.emExecucao ? 'A análise está rodando. Pode levar alguns minutos.' : 'Ainda não há análise para este mês.'}
        </p>
      )}

      {registro && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {([
              ['Falhas no mês', casos.length],
              ['Severidade alta', casos.filter((c) => c.severidade === 'alta').length],
              ['Contratos afetados', new Set(casos.map((c) => c.contrato).filter(Boolean)).size],
              ['Reincidentes', casos.filter((c) => c.reincidente).length],
            ] as [string, number][]).map(([t, v]) => (
              <Card key={t} className="p-4">
                <p className="text-[11px] uppercase tracking-wider text-on-surface-variant">{t}</p>
                <p className="text-2xl font-bold text-on-surface">{v.toLocaleString('pt-BR')}</p>
              </Card>
            ))}
          </div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            <Resumo titulo="Top 5 do mês" itens={contar(casos, (c) => nomeRegra(c.regra)).slice(0, 5)} />
            <Resumo titulo="Por módulo" itens={contar(casos, (c) => painel.modulos[c.modulo])} />
            <Resumo titulo="Por severidade" itens={contar(casos, (c) => NOME_SEVERIDADE[c.severidade])} />
            <Resumo titulo="Por cidade" itens={contar(casos, (c) => c.cidade)} />
            <Resumo titulo="Por equipe" itens={contar(casos, (c) => c.equipe)} />
            <Resumo titulo="Por área responsável" itens={contar(casos, (c) => c.area)} />
          </div>

          <Card>
            <CardHeader title="Casos" subtitle={`${visiveis.length.toLocaleString('pt-BR')} de ${casos.length.toLocaleString('pt-BR')}`}
              action={<Button variant="secondary" icon={<Download size={14} />} disabled={!visiveis.length} onClick={exportar}>Exportar (Excel)</Button>} />
            <div className="flex flex-wrap gap-2 p-3 border-b border-outline">
              <input className={cn(CAMPO, 'w-56')} value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Contrato, cliente ou protocolo" />
              {FILTROS.map(([k, nome]) => (
                <select key={k} className={cn(CAMPO, 'max-w-[180px]')} value={filtros[k] ?? ''} onChange={(e) => setFiltros({ ...filtros, [k]: e.target.value })}>
                  <option value="">{nome}: todos</option>
                  {contar(casos, (c) => rotulo(k, c)).map(([v]) => <option key={v} value={v}>{v}</option>)}
                </select>
              ))}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-outline text-left text-on-surface-variant">
                    {['Cliente', 'Protocolo', 'Data do fato', 'Falha e evidência', 'Ação sugerida', 'Severidade', 'Responsável'].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {visiveis.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA).map((c) => (
                    <tr key={c.chave} className="border-b border-outline align-top text-on-surface/85">
                      <td className="px-3 py-2">{c.cliente || '—'}<span className="block text-[10px] text-on-surface-variant">#{c.contrato || '—'} · {c.cidade || '—'} · {c.empresa} · {c.segmento || '—'}</span></td>
                      <td className="px-3 py-2 font-mono">{c.protocolo}</td>
                      <td className="px-3 py-2 font-mono whitespace-nowrap">{dataBR(c.data)}{c.atrasado && <span className="block text-[10px] text-risk-critical">registro atrasado</span>}</td>
                      <td className="px-3 py-2 min-w-[240px]">{nomeRegra(c.regra)}<span className="block text-[10px] text-on-surface-variant">{painel.modulos[c.modulo]} · {c.evidencia}{c.reincidente && ' · reincidente'}</span></td>
                      <td className="px-3 py-2 min-w-[200px]">{c.acao}</td>
                      <td className="px-3 py-2">{NOME_SEVERIDADE[c.severidade]}</td>
                      <td className="px-3 py-2">{c.area}<span className="block text-[10px] text-on-surface-variant">{c.equipe}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-end gap-2 p-3 text-xs text-on-surface-variant">
              <Button variant="secondary" disabled={pagina === 0} onClick={() => setPagina(pagina - 1)}>Anterior</Button>
              <span>{pagina + 1} de {paginas}</span>
              <Button variant="secondary" disabled={pagina + 1 >= paginas} onClick={() => setPagina(pagina + 1)}>Próxima</Button>
            </div>
          </Card>
        </>
      )}

      <EvolutionTable painel={painel} executar={executar} />
    </div>
  )
}
