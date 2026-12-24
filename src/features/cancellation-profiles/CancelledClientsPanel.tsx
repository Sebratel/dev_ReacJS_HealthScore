import { SegmentationSelects } from '@/components/ui/ContractFilters'
import { EMPTY_SEGMENTATION, hasSegmentation, type SegmentationFilters } from '@/utils/segmentation'
import { useEffect, useMemo, useState } from 'react'
import {
  UserMinus, Search, FileText, MapPin, X, ChevronDown, ChevronUp,
  Loader2, AlertTriangle, Lock, RefreshCw, DollarSign, Wrench, PackageOpen,
  MessageSquare, Router, CalendarX,
} from 'lucide-react'
import { Card, CardHeader } from '@/components/ui/Card'
import { cn, formatCurrency } from '@/utils/cn'
import { fetchCancelledClients, ApiError, type CancelledClient, type CancelledClientsResult, type MotiveAgg } from './suggestionsApi'
import ScoreTimeline from '@/features/score-history/ScoreTimeline'
import { Activity } from 'lucide-react'
import { useChartTokens } from '@/hooks/useChartTokens'

const PAGE_SIZE = 15

const fmtDateBR = (iso: string | null) => {
  if (!iso) return '—'
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

// Tempo de contrato (meses) entre a assinatura e o cancelamento.
function contractMonths(c: CancelledClient): number | null {
  if (!c.contractDate || !c.cancellationDate) return null
  const a = new Date(c.contractDate).getTime(), b = new Date(c.cancellationDate).getTime()
  if (isNaN(a) || isNaN(b)) return null
  return Math.max(0, Math.round((b - a) / (30.44 * 86400000)))
}

// ─── Blocos do perfil compacto ─────────────────────────────────
function Stat({ label, value, danger }: { label: string; value: string | number; danger?: boolean }) {
  return (
    <div className="rounded-lg bg-surface-container-low/60 border border-outline px-2.5 py-1.5 min-w-0">
      <p className="text-[9px] uppercase tracking-wider text-on-surface-variant truncate">{label}</p>
      <p className={cn('text-xs font-mono font-semibold mt-0.5 truncate', danger ? 'text-risk-critical' : 'text-on-surface')}>{value}</p>
    </div>
  )
}

function Chips({ items }: { items: string[] }) {
  if (!items.length) return <span className="text-[10px] text-on-surface-variant/90">—</span>
  return (
    <div className="flex flex-wrap gap-1">
      {items.slice(0, 8).map((t) => (
        <span key={t} className="text-[10px] px-1.5 py-0.5 rounded bg-surface-container-low border border-outline text-on-surface/70 truncate max-w-[180px]" title={t}>{t}</span>
      ))}
      {items.length > 8 && <span className="text-[10px] text-on-surface-variant/90">+{items.length - 8}</span>}
    </div>
  )
}

function ProfileGroup({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-surface-container-lowest border border-outline p-3">
      <div className="flex items-center gap-1.5 mb-2 text-on-surface/85">
        <span className="text-primary">{icon}</span>
        <span className="text-[10px] font-semibold uppercase tracking-wider">{title}</span>
      </div>
      {children}
    </div>
  )
}

// Perfil compacto do cliente cancelado — todos os sinais que temos na base.
export function CancelledProfile({ c }: { c: CancelledClient }) {
  const months = contractMonths(c)
  const overdue = c.lateInvoices + c.overdueInvoices
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
      <ProfileGroup icon={<FileText size={12} />} title="Contrato">
        <div className="grid grid-cols-2 gap-1.5">
          <Stat label="Contrato" value={c.contractNumber || '—'} />
          <Stat label="Mensalidade" value={formatCurrency(c.monthlyValue)} />
          <Stat label="Contratado em" value={fmtDateBR(c.contractDate)} />
          <Stat label="Cancelado em" value={fmtDateBR(c.cancellationDate)} danger />
          <Stat label="Tempo de contrato" value={months === null ? '—' : `${months} meses`} />
          <Stat label="Forma pagamento" value={c.paymentForm} />
          <Stat label="Plano" value={c.plan} />
          <Stat label="Vendedor" value={c.seller} />
          <div className="col-span-2"><Stat label="Motivo do cancelamento" value={c.cancellationMotive || 'Não informado'} danger={!!c.cancellationMotive} /></div>
        </div>
      </ProfileGroup>

      <ProfileGroup icon={<DollarSign size={12} />} title="Financeiro">
        <div className="grid grid-cols-2 gap-1.5">
          <Stat label="Faturas no prazo" value={c.onTimeInvoices} />
          <Stat label="Em atraso / abertas" value={overdue} danger={overdue > 0} />
          <Stat label="Total de faturas" value={c.totalInvoices} />
          <Stat label="Renegociações" value={c.renegotiations} danger={c.renegotiations > 0} />
          <Stat label="Desbloq. confiança" value={c.trustReleases} danger={c.trustReleases > 0} />
        </div>
      </ProfileGroup>

      <ProfileGroup icon={<MessageSquare size={12} />} title="Relacionamento">
        <div className="grid grid-cols-2 gap-1.5 mb-2">
          <Stat label="Protocolos" value={c.relProtocolCount} />
          <Stat label="Ameaças de cancel." value={c.relCancelThreats} danger={c.relCancelThreats > 0} />
          <Stat label="Recorrência (dias)" value={c.relRecurrenceDays || '—'} />
          <Stat label="Excedente SLA (h)" value={c.relAvgOverageHours || '—'} />
        </div>
        <Chips items={c.relTypes} />
      </ProfileGroup>

      <ProfileGroup icon={<Wrench size={12} />} title="Manutenção">
        <div className="grid grid-cols-2 gap-1.5 mb-2">
          <Stat label="Protocolos" value={c.protocolCount} />
          <Stat label="Agendamentos" value={c.scheduleCount} />
          <Stat label="SLA estourado" value={c.slaLateCount} danger={c.slaLateCount > 0} />
          <Stat label="SLA médio (dias)" value={c.avgSlaDays || '—'} />
        </div>
        <Chips items={c.reasons} />
      </ProfileGroup>

      <ProfileGroup icon={<PackageOpen size={12} />} title="Instalação">
        <div className="grid grid-cols-2 gap-1.5">
          <Stat label="Protocolos" value={c.installProtocols} />
          <Stat label="Agendamentos" value={c.installScheduleCount} />
          <Stat label="SLA estourado" value={c.installSlaLateCount} danger={c.installSlaLateCount > 0} />
          <Stat label="BKO (h úteis)" value={c.installJourney?.bkoHours ?? '—'} />
          <Stat label="Agend.→alocação (h)" value={c.installJourney?.installHours ?? '—'} />
        </div>
      </ProfileGroup>

      <ProfileGroup icon={<Router size={12} />} title="Equipamentos">
        <Chips items={c.equipment} />
      </ProfileGroup>

      <div className="lg:col-span-3">
        <ProfileGroup icon={<Activity size={12} />} title="Histórico de Health Score">
          <ScoreTimeline clientId={c.clientId} />
        </ProfileGroup>
      </div>
    </div>
  )
}

// ─── Linha da tabela (expansível) ──────────────────────────────
function Row({ c }: { c: CancelledClient }) {
  const [open, setOpen] = useState(false)
  const overdue = c.lateInvoices + c.overdueInvoices
  const months = contractMonths(c)
  return (
    <>
      <tr className="border-b border-outline hover:bg-surface-container-low/70 cursor-pointer transition-colors" onClick={() => setOpen((v) => !v)}>
        <td className="px-4 py-2.5">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 bg-risk-critical/15 text-risk-critical">{c.name[0]}</div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-on-surface truncate max-w-[180px]">{c.name}</p>
              <p className="text-[10px] text-on-surface-variant font-mono">{c.contractNumber || c.clientId}</p>
            </div>
          </div>
        </td>
        <td className="px-4 py-2.5 text-xs text-on-surface/70">{c.city}</td>
        <td className="px-4 py-2.5 text-xs text-on-surface/70 truncate max-w-[140px]">{c.plan}</td>
        <td className="px-4 py-2.5 text-xs font-mono text-on-surface/85 text-right">{formatCurrency(c.monthlyValue)}</td>
        <td className="px-4 py-2.5 text-xs font-mono text-risk-critical">{fmtDateBR(c.cancellationDate)}</td>
        <td className="px-4 py-2.5 text-xs font-mono text-on-surface/70 text-right hidden sm:table-cell">{months === null ? '—' : `${months}m`}</td>
        <td className="px-4 py-2.5 text-[10px] font-mono hidden md:table-cell">
          <span className={overdue > 0 ? 'text-risk-critical' : 'text-on-surface-variant/90'}>{overdue} fat. atr.</span>
          <span className="text-on-surface-variant/90"> · </span>
          <span className={c.relCancelThreats > 0 ? 'text-risk-high' : 'text-on-surface-variant/90'}>{c.relCancelThreats} ameaça(s)</span>
        </td>
        <td className="px-4 py-2.5 text-on-surface-variant">{open ? <ChevronUp size={12} /> : <ChevronDown size={12} />}</td>
      </tr>
      {open && (
        <tr className="border-b border-outline bg-surface-container-low/40">
          <td colSpan={8} className="px-5 py-4"><CancelledProfile c={c} /></td>
        </tr>
      )}
    </>
  )
}

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; error: ApiError }
  | { status: 'ready'; data: CancelledClientsResult }

// ─── Painel ────────────────────────────────────────────────────
export default function CancelledClientsPanel() {
  // Motivo de cancelamento é identidade sem ordem — rampa categórica, não a de risco.
  const { categorical } = useChartTokens()
  const [contract, setContract] = useState('')
  const [name, setName] = useState('')
  const [city, setCity] = useState('')
  const [motive, setMotive] = useState('')
  const [seg, setSeg] = useState<SegmentationFilters>(EMPTY_SEGMENTATION)
  const [page, setPage] = useState(0)
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  // Mantém a última lista de cidades/motivos — não pisca durante o loading.
  const [cities, setCities] = useState<string[]>([])
  const [motives, setMotives] = useState<MotiveAgg[]>([])

  // Debounce dos filtros de texto (400ms) — cada tecla não vira request.
  const [debounced, setDebounced] = useState({ contract: '', name: '' })
  useEffect(() => {
    const t = setTimeout(() => setDebounced({ contract, name }), 400)
    return () => clearTimeout(t)
  }, [contract, name])
  useEffect(() => { setPage(0) }, [debounced, city, motive, seg])

  useEffect(() => {
    let alive = true
    setState((s) => (s.status === 'ready' ? s : { status: 'loading' }))
    fetchCancelledClients({ contract: debounced.contract, name: debounced.name, city, motive, ...seg, page, pageSize: PAGE_SIZE })
      .then((data) => { if (!alive) return; setState({ status: 'ready', data }); setCities(data.cities); setMotives(data.motives ?? []) })
      .catch((e) => { if (!alive) return; setState({ status: 'error', error: e instanceof ApiError ? e : new ApiError(0, 'Erro inesperado.') }) })
    return () => { alive = false }
  }, [debounced, city, motive, seg, page])

  const data = state.status === 'ready' ? state.data : null
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  const hasFilter = !!(contract || name || city || motive) || hasSegmentation(seg)
  const clearFilters = () => { setContract(''); setName(''); setCity(''); setMotive(''); setSeg(EMPTY_SEGMENTATION) }

  const totalMotive = useMemo(() => motives.reduce((a, m) => a + m.count, 0), [motives])
  const hasMotives = motives.length > 0 && !(motives.length === 1 && motives[0].value === 'Não informado')

  const windowLabel = useMemo(() => {
    const w = data?.materializedWindow
    return w ? `${fmtDateBR(w.from)} – ${fmtDateBR(w.to)}` : ''
  }, [data])

  return (
    <Card className="shadow-card-md">
      <CardHeader
        title="Perfil dos Clientes Cancelados"
        subtitle={data ? `${data.total.toLocaleString('pt-BR')} cancelamentos${windowLabel ? ` · ${windowLabel}` : ''}` : 'Quem cancelou e com quais sinais'}
        icon={<UserMinus size={14} />}
      />

      {/* Faixa de motivos (clicável) — resumo + filtro em um só lugar */}
      {hasMotives && (
        <div className="px-5 pt-3 flex items-center gap-1.5 flex-wrap">
          <span className="text-[10px] uppercase tracking-wider text-on-surface-variant font-semibold pr-1">Motivo</span>
          <button
            onClick={() => setMotive('')}
            className={cn('flex items-center gap-1.5 text-[11px] px-2.5 h-7 rounded-lg border transition-all', !motive ? 'border-primary/40 bg-primary/10 text-on-surface' : 'border-outline text-on-surface/70 hover:text-on-surface hover:border-outline-strong')}
          >
            Todos <span className="font-mono opacity-60">{totalMotive.toLocaleString('pt-BR')}</span>
          </button>
          {motives.map((m, i) => {
            const sel = motive === m.value
            const share = totalMotive ? Math.round((m.count / totalMotive) * 100) : 0
            const avg = m.count ? m.mrr / m.count : 0
            return (
              <button
                key={m.value}
                onClick={() => setMotive(sel ? '' : m.value)}
                title={`${m.value} · ${m.count} cancelamento(s) · ticket médio ${formatCurrency(avg)}/mês`}
                className={cn('flex items-center gap-1.5 text-[11px] px-2.5 h-7 rounded-lg border transition-all max-w-[240px]', sel ? 'border-primary/40 bg-primary/10 text-on-surface' : 'border-outline text-on-surface/70 hover:text-on-surface hover:border-outline-strong')}
              >
                <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: categorical[i % categorical.length] }} />
                <span className="truncate">{m.value}</span>
                <span className="font-mono opacity-60 shrink-0">{m.count} · {share}%</span>
              </button>
            )
          })}
        </div>
      )}

      {/* Filtros */}
      <div className="px-5 pt-3 flex items-center gap-2 flex-wrap">
        <div className="relative flex items-center">
          <FileText size={12} className="absolute left-2.5 text-on-surface-variant pointer-events-none" />
          <input value={contract} onChange={(e) => setContract(e.target.value)} placeholder="Contrato (nº / id)"
            className="pl-7 pr-2.5 h-8 w-40 text-xs bg-surface-container-low border border-outline rounded-lg text-on-surface/85 placeholder-on-surface-variant/90 focus:outline-none focus:border-primary/50 transition-all" />
        </div>
        <div className="relative flex items-center">
          <Search size={12} className="absolute left-2.5 text-on-surface-variant pointer-events-none" />
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome do cliente"
            className="pl-7 pr-2.5 h-8 w-48 text-xs bg-surface-container-low border border-outline rounded-lg text-on-surface/85 placeholder-on-surface-variant/90 focus:outline-none focus:border-primary/50 transition-all" />
        </div>
        <div className="relative flex items-center">
          <MapPin size={12} className="absolute left-2.5 text-on-surface-variant pointer-events-none z-10" />
          <select value={city} onChange={(e) => setCity(e.target.value)}
            className="pl-7 pr-7 h-8 w-44 text-xs bg-surface-container-low border border-outline rounded-lg text-on-surface/85 focus:outline-none focus:border-primary/50 transition-all appearance-none cursor-pointer">
            <option value="">Todas as cidades</option>
            {cities.map((ct) => <option key={ct} value={ct}>{ct}</option>)}
          </select>
        </div>
        <SegmentationSelects value={seg} onChange={(p) => setSeg((v) => ({ ...v, ...p }))} />
        {hasFilter && (
          <button onClick={clearFilters} className="flex items-center gap-1 text-[11px] text-on-surface/70 hover:text-on-surface px-2 h-8 rounded-lg border border-outline hover:border-outline-strong transition-all">
            <X size={12} /> Limpar
          </button>
        )}
        {state.status === 'loading' && <Loader2 size={14} className="animate-spin text-on-surface-variant ml-1" />}
      </div>

      {/* Estados de erro */}
      {state.status === 'error' && (
        <div className="px-5 py-6 space-y-3">
          <div className="flex items-start gap-2.5 text-sm text-risk-critical">
            {state.error.status === 401 ? <Lock size={16} className="mt-0.5 shrink-0" /> : state.error.status === 503 ? <CalendarX size={16} className="mt-0.5 shrink-0" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0" />}
            <div>
              <p className="font-medium text-on-surface">
                {state.error.status === 503 ? 'Cancelados ainda não disponíveis' : state.error.status === 401 ? 'Sessão expirada' : 'Não foi possível listar os cancelados'}
              </p>
              <p className="mt-0.5 text-[12px] text-on-surface/70">{state.error.message}</p>
            </div>
          </div>
          <button onClick={() => setPage((p) => p)} className="flex items-center gap-1.5 rounded-md border border-outline px-3 py-1.5 text-[12px] text-on-surface/85 hover:border-outline-strong hover:text-on-surface transition-colors">
            <RefreshCw size={13} /> Tentar novamente
          </button>
        </div>
      )}

      {/* Tabela */}
      {state.status !== 'error' && (
        <>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-outline bg-surface-container-low/50">
                  {['Cliente', 'Cidade', 'Plano', 'Mensalidade', 'Cancelado em', 'Tempo', 'Sinais', ''].map((h, i) => (
                    <th key={h || i} className={cn('px-4 py-2.5 text-left text-[10px] text-on-surface-variant uppercase tracking-wider font-medium whitespace-nowrap', (h === 'Mensalidade' || h === 'Tempo') && 'text-right', h === 'Tempo' && 'hidden sm:table-cell', h === 'Sinais' && 'hidden md:table-cell')}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data?.rows.map((c) => <Row key={`${c.clientId}-${c.contractNumber}`} c={c} />)}
                {state.status === 'loading' && !data && (
                  <tr><td colSpan={8} className="px-4 py-10 text-center text-xs text-on-surface-variant"><Loader2 size={14} className="animate-spin inline mr-2" />Carregando cancelados…</td></tr>
                )}
                {data && data.rows.length === 0 && (
                  <tr><td colSpan={8} className="px-4 py-10 text-center text-xs text-on-surface-variant">Nenhum cancelamento encontrado com esses filtros.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Paginação */}
          <div className="flex items-center justify-between px-5 py-3 border-t border-outline">
            <span className="text-[10px] text-on-surface-variant">
              {data && data.total > 0
                ? `${(data.page * data.pageSize + 1).toLocaleString('pt-BR')}–${Math.min((data.page + 1) * data.pageSize, data.total).toLocaleString('pt-BR')} de ${data.total.toLocaleString('pt-BR')}`
                : '—'}
            </span>
            <div className="flex gap-1.5 items-center">
              <button disabled={page === 0} onClick={() => setPage((p) => p - 1)} className="text-[10px] px-2.5 py-1 rounded border border-outline text-on-surface/70 disabled:opacity-30 hover:border-outline-strong transition-all">Anterior</button>
              <span className="text-[10px] text-on-surface-variant px-1 font-mono">{page + 1}/{totalPages}</span>
              <button disabled={!data || page >= totalPages - 1} onClick={() => setPage((p) => p + 1)} className="text-[10px] px-2.5 py-1 rounded border border-outline text-on-surface/70 disabled:opacity-30 hover:border-outline-strong transition-all">Próxima</button>
            </div>
          </div>
        </>
      )}
    </Card>
  )
}
