import { useEffect } from 'react'
import { X, SlidersHorizontal, RotateCcw } from 'lucide-react'
import { useAppStore } from '@/store/appStore'
import { cn } from '@/utils/cn'

interface Props { open: boolean; onClose: () => void }

export function SupportEngineConfigModal({ open, onClose }: Props) {
  const indicator = useAppStore((s) => s.supportConfig.indicators.protocolCount)
  const updateSupportIndex = useAppStore((s) => s.updateSupportIndex)
  const resetSupportConfig = useAppStore((s) => s.resetSupportConfig)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-scrim/60 backdrop-blur-sm animate-fade-in" onClick={onClose} />
      <div className="relative w-full max-w-xl max-h-[88vh] flex flex-col bg-surface-container-low border border-outline rounded-2xl shadow-2xl animate-slide-up">
        <div className="flex items-start justify-between px-5 py-4 border-b border-outline shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-primary to-secondary flex items-center justify-center"><SlidersHorizontal size={15} className="text-[#fff]" /></div>
            <div>
              <h2 className="text-sm font-bold text-on-surface">Configuração — Suporte</h2>
              <p className="text-[11px] text-on-surface-variant">Faixas de média mensal de acionamentos remotos</p>
            </div>
          </div>
          <button onClick={onClose} className="text-on-surface-variant hover:text-on-surface transition-colors p-1" aria-label="Fechar"><X size={18} /></button>
        </div>

        <div className="flex-1 overflow-y-auto scrollbar-thin px-5 py-4">
          <p className="text-sm font-semibold text-on-surface">{indicator.label}</p>
          <p className="text-[11px] text-on-surface-variant mt-0.5 mb-3 leading-relaxed">{indicator.description}</p>
          <div className="space-y-1">
            {indicator.indices.map((idx) => (
              <label key={idx.key} className="flex items-center justify-between gap-2 bg-surface/50 rounded-lg px-3 py-1.5">
                <span className="text-xs text-on-surface/85">{idx.label}</span>
                <span className="flex items-center gap-1.5">
                  <input type="number" value={idx.points} onChange={(e) => updateSupportIndex('protocolCount', idx.key, Number(e.target.value))}
                    className={cn('w-16 bg-surface border border-outline rounded-md px-2 py-1 text-sm font-mono text-right focus:outline-none focus:border-primary/50',
                      idx.points > 0 ? 'text-risk-low' : idx.points < 0 ? 'text-risk-critical' : 'text-on-surface/70')} />
                  <span className="text-[10px] text-on-surface-variant">pts</span>
                </span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between px-5 py-3 border-t border-outline shrink-0">
          <button onClick={resetSupportConfig} className="flex items-center gap-1.5 text-[11px] text-on-surface-variant hover:text-on-surface/85 transition-colors"><RotateCcw size={12} />Restaurar padrão</button>
          <button onClick={onClose} className="text-[11px] px-3.5 py-1.5 rounded-lg bg-primary/15 text-primary border border-primary/30 hover:bg-primary/25 transition-all font-medium">Concluir</button>
        </div>
      </div>
    </div>
  )
}
