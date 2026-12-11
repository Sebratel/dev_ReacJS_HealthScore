import { useEffect } from 'react'
import { PackageOpen } from 'lucide-react'
import { realInstallation } from '@/data/realClients'
import { useAppStore } from '@/store/appStore'
import type { InstallationEngineData, InstallationEngineScore } from '@/types'
import type { DataColumn } from '@/components/ui/EngineDataModal'
import { EngineScreen } from '@/features/engines/EngineScreen'
import { InstallationEngineConfigModal } from './InstallationEngineConfigModal'

const fmtH = (h: number | null | undefined) => (h == null ? '—' : `${h.toFixed(1).replace('.', ',')}h`)

const DATA_COLUMNS: DataColumn[] = [
  { key: 'name', label: 'Cliente', value: (c) => c.customerName },
  { key: 'contract', label: 'Contrato', value: (c) => c.contractNumber || '—' },
  { key: 'city', label: 'Cidade', value: (c) => c.city },
  { key: 'mrr', label: 'MRR', align: 'right', value: (c) => c.monthlyValue },
  { key: 'protocols', label: 'Protocolos', align: 'right', value: (c) => c.protocolCount },
  { key: 'schedules', label: 'Agendamentos', align: 'right', value: (c) => c.scheduleCount },
  { key: 'slaLate', label: 'SLA atrasado', align: 'right', value: (c) => c.slaLateCount },
  // M8/M12: trechos da 1ª instalação (vazio = neutro: sem dado, em aberto ou fora da regra)
  { key: 'jProtocol', label: '1ª instalação (protocolo)', value: (c) => c.journey?.protocol ?? '—' },
  { key: 'jChannel', label: 'Canal', value: (c) => c.journey?.channel ?? '—' },
  { key: 'jSale', label: 'Venda→cadastro (h úteis)', align: 'right', value: (c) => c.journey?.saleHours ?? '' },
  { key: 'jSaleNote', label: 'Venda→cadastro (obs.)', value: (c) => c.journey?.saleNote ?? '' },
  { key: 'jBko', label: 'Cadastro→agend. (h úteis)', align: 'right', value: (c) => c.journey?.bkoHours ?? '' },
  { key: 'jOld', label: 'Contrato antigo', value: (c) => (c.journey ? (c.journey.oldContract ? 'sim' : 'não') : '') },
  { key: 'jInst', label: 'Agend.→alocação (h corridas)', align: 'right', value: (c) => c.journey?.installHours ?? '' },
  { key: 'jInstNote', label: 'Agend.→alocação (obs.)', value: (c) => c.journey?.installNote ?? '' },
  { key: 'techs', label: 'Técnicos', value: (c) => c.technicians.join(', ') || '—' },
]

export default function InstallationEnginePage() {
  const config = useAppStore((s) => s.installationConfig)
  const thresholds = useAppStore((s) => s.healthThresholds)
  const sync = useAppStore((s) => s.syncInstallationLists)
  useEffect(() => { sync({ technician: realInstallation.technicians.map((e) => ({ key: e.value, label: e.value })) }) }, [sync])

  return (
    <EngineScreen<InstallationEngineData, InstallationEngineScore>
      engineKey="installation"
      icon={<PackageOpen size={18} className="text-[#fff]" />}
      title="Instalação"
      subtitle="Score da 1ª instalação: venda → cadastro, cadastro → agendamento (BKO), agendamento → alocação, SLA e improdutivas — pontuado no servidor."
      config={config}
      thresholds={thresholds}
      analyzedLabel="c/ instalação"
      rankingTitle="Ranking de Instalação"
      rankingSubtitle="Clientes ordenados por Health Score de instalação (pior primeiro)"
      tableHeaders={['BKO', 'Agend.→Aloc.', 'SLA']}
      columns={[
        { header: 'BKO', sortKey: 'journey.bkoHours', cell: (s) => <span className="text-[10px] text-on-surface-variant font-mono">{fmtH(s.journey?.bkoHours)}</span> },
        { header: 'Agend.→Aloc.', sortKey: 'journey.installHours', cell: (s) => <span className="text-[10px] text-on-surface-variant font-mono">{fmtH(s.journey?.installHours)}</span> },
        { header: 'SLA', sortKey: 'slaLateCount', cell: (s) => <span className="text-[10px] text-on-surface-variant font-mono"><span className={s.slaLateCount ? 'text-risk-critical' : ''}>{s.slaLateCount} atr.</span></span> },
      ]}
      dataTitle="Dados — Instalação"
      dataColumns={DATA_COLUMNS}
      buildAggregates={() => [
        { title: 'Técnicos', entries: realInstallation.technicians.map((e) => ({ label: e.value, value: e.count })) },
      ]}
      renderConfigModal={(open, onClose) => <InstallationEngineConfigModal open={open} onClose={onClose} />}
    />
  )
}
