import { useEffect, useState } from 'react'
import { Scale } from 'lucide-react'
import { Card, CardHeader } from '@/components/ui/Card'
import { useRole } from '@/features/auth/access'
import { apiFetch } from '@/lib/apiClient'
import {
  DEFAULT_MODULE_WEIGHTS, EQUAL_MODULE_WEIGHTS, MODULE_KEYS, MODULE_LABELS,
  resolveWeights, sumWeights, validateWeights, type ModuleWeights,
} from '@/utils/moduleWeights'

interface Change { at: string; by: string; previous: ModuleWeights; weights: ModuleWeights }

const resumo = (w: ModuleWeights) => MODULE_KEYS.map((k) => `${MODULE_LABELS[k]} ${w[k]}`).join(' · ')

// Grava só no botão Salvar (nunca automático): o peso muda a nota de todos os
// contratos, e o histórico precisa apontar quem de fato decidiu.
export function ModuleWeightsCard() {
  const { isAdmin } = useRole()
  const [saved, setSaved] = useState<ModuleWeights | null>(null)
  const [draft, setDraft] = useState<ModuleWeights>(DEFAULT_MODULE_WEIGHTS)
  const [history, setHistory] = useState<Change[]>([])
  const [msg, setMsg] = useState('')
  const [saving, setSaving] = useState(false)

  const apply = (weights: unknown, changes?: Change[]) => {
    const w = resolveWeights(weights)
    setSaved(w); setDraft(w); setHistory(changes ?? [])
  }

  useEffect(() => {
    apiFetch('/api/config')
      .then(async (res) => {
        if (!res.ok) throw new Error()
        const d = await res.json()
        apply(d.moduleWeights, d.moduleWeightsHistory)
      })
      .catch(() => setMsg('Não foi possível carregar os pesos em vigor.'))
  }, [])

  const erro = validateWeights(draft)
  const changed = saved !== null && MODULE_KEYS.some((k) => draft[k] !== saved[k])

  const save = async () => {
    setSaving(true); setMsg('')
    try {
      const res = await apiFetch('/api/config/weights', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ weights: draft }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error)
      apply(d.moduleWeights, d.moduleWeightsHistory)
      setMsg('Pesos salvos.')
    } catch (e) {
      setMsg((e as Error).message || 'Não foi possível salvar.')
    } finally {
      setSaving(false)
    }
  }

  const button = 'rounded-md border border-outline px-3 py-1.5 text-[11px] font-medium disabled:opacity-40'

  return (
    <Card>
      <CardHeader
        title="Pesos dos módulos"
        subtitle="Nota do contrato e Health Global. Módulo ausente tem o peso redistribuído entre os demais."
        icon={<Scale size={16} />}
      />
      <div className="px-5 py-4 space-y-3">
        {MODULE_KEYS.map((k) => (
          <label key={k} className="flex items-center gap-3 bg-surface/50 rounded-lg px-3 py-2">
            <span className="text-sm font-medium text-on-surface flex-1">{MODULE_LABELS[k]}</span>
            <input
              type="number" min={0} max={100} step={0.5}
              value={draft[k]}
              disabled={!isAdmin || saved === null}
              onChange={(e) => { setMsg(''); setDraft({ ...draft, [k]: Number(e.target.value) }) }}
              className="w-20 bg-surface border border-outline rounded-md px-2 py-1 text-sm font-mono text-right text-on-surface focus:outline-none focus:border-primary/50 disabled:opacity-50"
            />
            <span className="text-[11px] text-on-surface-variant">%</span>
          </label>
        ))}

        <p className={`text-[11px] font-mono ${erro ? 'text-risk-critical' : 'text-on-surface-variant'}`}>
          {erro ?? `Soma: ${sumWeights(draft)}%`}
        </p>

        {isAdmin ? (
          <div className="flex flex-wrap items-center gap-2">
            <button className={`${button} bg-primary/15 text-primary`} disabled={!changed || !!erro || saving} onClick={save}>
              {saving ? 'Salvando…' : 'Salvar pesos'}
            </button>
            <button className={button} onClick={() => setDraft(DEFAULT_MODULE_WEIGHTS)}>Proposta da PMO</button>
            <button className={button} onClick={() => setDraft(EQUAL_MODULE_WEIGHTS)}>Pesos iguais (média simples)</button>
            <span role="status" className="text-[11px] text-on-surface-variant">{msg}</span>
          </div>
        ) : (
          <p className="text-[11px] text-on-surface-variant">Os pesos valem para todos os setores: só um administrador altera. {msg}</p>
        )}

        {history.length > 0 && (
          <details className="text-[11px] text-on-surface-variant">
            <summary className="cursor-pointer">Histórico de alterações ({history.length})</summary>
            <ul className="mt-2 space-y-2">
              {[...history].reverse().map((h) => (
                <li key={h.at}>
                  <strong>{new Date(h.at).toLocaleString('pt-BR')} · {h.by}</strong>
                  <br />Antes: {resumo(h.previous)}
                  <br />Depois: {resumo(h.weights)}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </Card>
  )
}
