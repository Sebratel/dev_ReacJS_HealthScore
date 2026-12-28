import { Fragment, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Card, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { cn } from '@/utils/cn'
import { criarTema, registrarAcao, salvarQuantidade, salvarRegra, type Painel, type Regra, type Severidade } from './exceptionsApi'
import { dataBR, nomeMes, semaforo, NOME_SEVERIDADE } from './exceptionsUtils'

const COR = { verde: 'bg-risk-low', amarelo: 'bg-risk-medium', vermelho: 'bg-risk-critical' }
export const CAMPO = 'h-9 px-2 text-xs bg-surface-container-low border border-outline rounded-lg text-on-surface'

interface Props { painel: Painel; executar: (fn: () => Promise<unknown>) => Promise<boolean> }

function DetalheRegra({ regra, painel, executar }: Props & { regra: Regra }) {
  const [form, setForm] = useState({ severidade: regra.severidade, area: regra.area, acao: regra.acao, meta: regra.meta == null ? '' : String(regra.meta) })
  const [plano, setPlano] = useState({ data: '', texto: '' })
  return (
    <div className="grid gap-4 lg:grid-cols-2 p-4 text-xs">
      <div className="space-y-2">
        <p className="text-on-surface/85">{regra.criterio}</p>
        <p className="text-on-surface-variant">Data do fato: {regra.campoData}.</p>
        {painel.pmo ? (
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={regra.ativa} onChange={(e) => executar(() => salvarRegra(regra.id, { ativa: e.target.checked }))} />
              Regra ativa
            </label>
            <select className={CAMPO} value={form.severidade} onChange={(e) => setForm({ ...form, severidade: e.target.value as Severidade })}>
              {Object.entries(NOME_SEVERIDADE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <input className={CAMPO} value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value })} placeholder="Área responsável" />
            <input className={cn(CAMPO, 'w-40')} type="number" min="0" step="0.1" value={form.meta} onChange={(e) => setForm({ ...form, meta: e.target.value })} placeholder="Meta por 100 prot." />
            <input className={cn(CAMPO, 'w-full')} value={form.acao} onChange={(e) => setForm({ ...form, acao: e.target.value })} placeholder="Ação sugerida" />
            <Button variant="secondary" onClick={() => executar(() => salvarRegra(regra.id, { ...form, meta: form.meta === '' ? null : Number(form.meta) }))}>Salvar regra</Button>
            <p className="w-full text-on-surface-variant">Severidade, área e ação valem a partir da próxima análise.</p>
          </div>
        ) : (
          <p className="text-on-surface-variant">Ação sugerida: {regra.acao}</p>
        )}
      </div>
      <div className="space-y-2">
        <p className="font-semibold text-on-surface">Plano de ação</p>
        {regra.planos.length === 0 && <p className="text-on-surface-variant">Nenhuma ação registrada.</p>}
        {regra.planos.map((p, i) => <p key={i} className="text-on-surface/85"><span className="font-mono">{dataBR(p.data)}</span> · {p.texto}</p>)}
        {painel.pmo && (
          <div className="flex flex-wrap gap-2">
            <input className={CAMPO} type="date" value={plano.data} onChange={(e) => setPlano({ ...plano, data: e.target.value })} />
            <input className={cn(CAMPO, 'flex-1 min-w-[200px]')} value={plano.texto} onChange={(e) => setPlano({ ...plano, texto: e.target.value })} placeholder="O que foi feito" />
            <Button variant="secondary" disabled={!plano.texto.trim()} onClick={async () => { if (await executar(() => registrarAcao(regra.id, plano.data, plano.texto))) setPlano({ data: '', texto: '' }) }}>Registrar</Button>
          </div>
        )}
      </div>
    </div>
  )
}

export function EvolutionTable({ painel, executar }: Props) {
  const [aberta, setAberta] = useState('')
  const [tema, setTema] = useState({ nome: '', modulo: 'field' })
  const { evolucao, regras, manuais, modulos } = painel
  const totalMes = (mes: string) => {
    const e = evolucao.find((x) => x.mes === mes)!
    const auto = Object.values(e.porRegra ?? {}).reduce((s, v) => s + v.qtd, 0)
    const manual = manuais.reduce((s, t) => s + (t.quantidades[mes] ?? 0), 0)
    return e.medido || manual ? auto + manual : '—'
  }
  return (
    <Card>
      <CardHeader title="Evolução por problema" subtitle="Quantidade e ocorrências por 100 protocolos. “—” = não medido. Clique na regra para ver critério, meta e plano de ação." />
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-outline text-on-surface-variant">
              <th className="px-4 py-2 text-left">Problema</th>
              {evolucao.map((m) => <th key={m.mes} className="px-3 py-2 text-right whitespace-nowrap">{nomeMes(m.mes)}{m.teste ? ' (teste)' : m.status === 'parcial' ? ' (parcial)' : ''}</th>)}
              <th className="px-3 py-2 text-right">Total oficial</th>
            </tr>
          </thead>
          <tbody>
            {regras.map((r) => (
              <Fragment key={r.id}>
                <tr className="border-b border-outline">
                  <td className="px-4 py-2">
                    <button className="flex items-start gap-1.5 text-left text-on-surface" onClick={() => setAberta(aberta === r.id ? '' : r.id)}>
                      {aberta === r.id ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      <span>{r.nome}{!r.ativa && ' (desligada)'}<span className="block text-[10px] text-on-surface-variant">{r.modulos.map((m) => modulos[m]).join(' e ')}{r.meta != null && ` · meta ${r.meta} por 100`}</span></span>
                    </button>
                  </td>
                  {evolucao.map((m, i) => {
                    const v = m.porRegra?.[r.id]
                    const anterior = evolucao[i - 1]?.porRegra?.[r.id]
                    const cor = semaforo(v?.taxa, r.meta)
                    return (
                      <td key={m.mes} className="px-3 py-2 text-right font-mono whitespace-nowrap">
                        {v ? (
                          <>
                            <span className="inline-flex items-center gap-1.5 text-on-surface">
                              {cor && <span className={cn('h-2 w-2 rounded-full', COR[cor])} title={`Semáforo: ${cor}`} />}
                              {v.qtd}{anterior && anterior.versao !== v.versao && <span title="O critério mudou a partir deste mês">*</span>}
                            </span>
                            <span className="block text-[10px] text-on-surface-variant">{v.taxa == null ? 'sem base' : `${v.taxa.toFixed(1)}/100`}</span>
                          </>
                        ) : <span className="text-on-surface-variant">—</span>}
                      </td>
                    )
                  })}
                  <td className="px-3 py-2 text-right font-mono text-on-surface">{evolucao.filter((m) => !m.teste).reduce((s, m) => s + (m.porRegra?.[r.id]?.qtd ?? 0), 0)}</td>
                </tr>
                {aberta === r.id && <tr className="border-b border-outline bg-surface-container-low/40"><td colSpan={evolucao.length + 2}><DetalheRegra key={r.id} regra={r} painel={painel} executar={executar} /></td></tr>}
              </Fragment>
            ))}
            {manuais.map((t) => (
              <tr key={t.id} className="border-b border-outline">
                <td className="px-4 py-2 text-on-surface">{t.nome}<span className="block text-[10px] text-on-surface-variant">{modulos[t.modulo]} · manual</span></td>
                {evolucao.map((m) => (
                  <td key={m.mes} className="px-3 py-2 text-right font-mono">
                    {painel.pmo ? (
                      <input key={t.quantidades[m.mes] ?? ''} className={cn(CAMPO, 'w-16 text-right')} type="number" min="0" defaultValue={t.quantidades[m.mes] ?? ''}
                        onBlur={(e) => { if (e.target.value !== String(t.quantidades[m.mes] ?? '')) executar(() => salvarQuantidade(t.id, m.mes, e.target.value)) }} />
                    ) : (t.quantidades[m.mes] ?? '—')}
                  </td>
                ))}
                <td className="px-3 py-2 text-right font-mono">{evolucao.filter((m) => !m.teste).reduce((s, m) => s + (t.quantidades[m.mes] ?? 0), 0)}</td>
              </tr>
            ))}
            <tr className="font-semibold text-on-surface">
              <td className="px-4 py-2">Total</td>
              {evolucao.map((m) => <td key={m.mes} className="px-3 py-2 text-right font-mono">{totalMes(m.mes)}</td>)}
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      {painel.pmo && (
        <div className="flex flex-wrap gap-2 p-4 border-t border-outline">
          <input className={cn(CAMPO, 'flex-1 min-w-[220px]')} value={tema.nome} onChange={(e) => setTema({ ...tema, nome: e.target.value })} placeholder="Novo tema manual (ainda sem detecção automática)" />
          <select className={CAMPO} value={tema.modulo} onChange={(e) => setTema({ ...tema, modulo: e.target.value })}>
            {Object.entries(modulos).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <Button variant="secondary" disabled={!tema.nome.trim()} onClick={async () => { if (await executar(() => criarTema(tema.nome, tema.modulo))) setTema({ ...tema, nome: '' }) }}>Incluir tema</Button>
        </div>
      )}
    </Card>
  )
}
