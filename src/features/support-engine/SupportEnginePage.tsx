import { Headset } from 'lucide-react'
import { useAppStore } from '@/store/appStore'
import type { SupportEngineData, SupportEngineScore, SupportProtocol } from '@/types'
import type { DataColumn } from '@/components/ui/EngineDataModal'
import { EngineScreen, IndicatorBreakdown } from '@/features/engines/EngineScreen'
import { fmtRate } from '@/features/field-engine/exposure'
import { SupportEngineConfigModal } from './SupportEngineConfigModal'

const TEAM_LABEL = { support: 'Suporte', cor: 'COR' } as const
const TEAM_OPTIONS = [
  { value: '', label: 'Equipe: Todos' },
  { value: 'suporte', label: 'Equipe: Suporte' },
  { value: 'cor', label: 'Equipe: COR' },
]

const nameOf = (p: SupportProtocol) => p.reason || p.type || '—'

const DATA_COLUMNS: DataColumn[] = [
  { key: 'name', label: 'Cliente', value: (c) => c.customerName },
  { key: 'contract', label: 'Contrato', value: (c) => c.contractNumber || '—' },
  { key: 'city', label: 'Cidade', value: (c) => c.city },
  { key: 'mrr', label: 'MRR', align: 'right', value: (c) => c.monthlyValue },
  { key: 'protocols', label: 'Acionamentos', align: 'right', value: (c) => c.protocolCount },
  { key: 'rate', label: 'Por mês', align: 'right', value: (c: SupportEngineScore) => fmtRate(c.monthlyRate) },
  { key: 'support', label: 'Suporte', align: 'right', value: (c) => c.supportCount },
  { key: 'cor', label: 'COR', align: 'right', value: (c) => c.corCount },
  { key: 'isa', label: 'Pela ISA', align: 'right', value: (c) => c.isaCount },
  { key: 'open', label: 'Em aberto', align: 'right', value: (c) => c.openCount },
  { key: 'failures', label: 'Falhas', align: 'right', value: (c) => c.failureCount },
  { key: 'names', label: 'Protocolos', value: (c: SupportEngineScore) => c.protocols.map((p) => `${p.number} ${nameOf(p)}`).join('; ') || '—' },
]

function ProtocolList({ score }: { score: SupportEngineScore }) {
  const total = score.protocolCount
  return (
    <div className="mt-3">
      <p className="text-[10px] text-on-surface-variant uppercase tracking-wider mb-1">
        Protocolos dos últimos 12 meses{total > score.protocols.length ? ` (${score.protocols.length} de ${total})` : ''}
      </p>
      <div className="max-h-56 overflow-y-auto scrollbar-thin">
        {score.protocols.map((p, i) => (
          <div key={`${p.number}-${i}`} className="flex gap-3 text-[11px] py-0.5 border-b border-outline/40">
            <span className="font-mono text-on-surface/70 w-20 shrink-0">{p.number || '—'}</span>
            <span className="font-mono text-on-surface-variant w-20 shrink-0">{p.date.split('-').reverse().join('/')}</span>
            <span className="w-14 shrink-0 text-on-surface/70">{TEAM_LABEL[p.team]}</span>
            <span className="flex-1 text-on-surface/85" title={p.type}>{nameOf(p)}</span>
            <span className="shrink-0 text-on-surface-variant">
              {[p.failure ? 'falha' : '', p.isa ? 'ISA' : '', p.open ? 'em aberto' : ''].filter(Boolean).join(' · ')}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function SupportEnginePage() {
  const config = useAppStore((s) => s.supportConfig)
  const thresholds = useAppStore((s) => s.healthThresholds)

  return (
    <EngineScreen<SupportEngineData, SupportEngineScore>
      engineKey="support"
      icon={<Headset size={18} className="text-[#fff]" />}
      title="Suporte"
      subtitle="Quantas vezes o cliente acionou e foi atendido remotamente por Suporte e COR: média por mês nos últimos 12 meses — pontuado no servidor."
      config={config}
      thresholds={thresholds}
      analyzedLabel="c/ acionamento"
      rankingTitle="Ranking de Suporte"
      rankingSubtitle="Contratos ordenados por Health Score de suporte (pior primeiro)"
      teamFilter={TEAM_OPTIONS}
      tableHeaders={['Acionamentos', 'Pela ISA']}
      columns={[
        { header: 'Acionamentos', sortKey: 'protocolCount', cell: (s) => <span className="text-[10px] text-on-surface-variant font-mono">{s.protocolCount} · {fmtRate(s.monthlyRate)}{s.corCount > 0 && <span> · {s.corCount} COR</span>}</span> },
        { header: 'Pela ISA', sortKey: 'isaCount', cell: (s) => <span className="text-[10px] text-on-surface-variant font-mono">{s.isaCount}</span> },
      ]}
      renderExpanded={(s) => (
        <>
          <p className="text-[10px] text-on-surface-variant uppercase tracking-wider mb-2">Indicadores — atributo × pontuação</p>
          <IndicatorBreakdown indicators={s.indicators} />
          <ProtocolList score={s} />
        </>
      )}
      dataTitle="Dados — Suporte"
      dataColumns={DATA_COLUMNS}
      buildAggregates={(_rows, agg) => [
        { title: 'Tipos de protocolo (listados)', entries: agg.typeBreakdown.map((t) => ({ label: t.type, value: t.count })) },
      ]}
      renderConfigModal={(open, onClose) => <SupportEngineConfigModal open={open} onClose={onClose} />}
    />
  )
}
