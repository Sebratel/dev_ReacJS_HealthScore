import type { SupportProtocol, SupportSignals } from '@/types'

/** Linha da Q_SUP_PROT / Q_COH_SUP → campo `support` do contrato. */
export function supportFromRow(r: Record<string, unknown>): SupportSignals {
  const n = (v: unknown) => Number(v) || 0
  const lista = Array.isArray(r.protocolos) ? (r.protocolos as Record<string, unknown>[]) : []
  const text = (v: unknown) => (v == null ? '' : String(v).trim())
  return {
    contacts: n(r.total),
    contactsCor: n(r.total_cor),
    contactsIsa: n(r.total_isa),
    contactsOpen: n(r.abertos),
    failures: n(r.falhas),
    protocols: lista.map((p): SupportProtocol => ({
      number: text(p.numero),
      date: text(p.data),
      team: p.equipe === 'cor' ? 'cor' : 'support',
      type: text(p.tipo),
      reason: text(p.motivo),
      isa: p.isa === true,
      open: p.aberto === true,
      failure: p.falha === true,
    })),
  }
}
