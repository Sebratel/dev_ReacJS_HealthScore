import type { Caso, Regra } from './exceptionsApi'

export const NOME_SEVERIDADE = { alta: 'Alta', media: 'Média', baixa: 'Baixa' } as const

export const nomeMes = (mes: string) => `${mes.slice(5)}/${mes.slice(0, 4)}`
export const dataBR = (iso: string) => iso.split('-').reverse().join('/')

/** Verde até a meta, amarelo até 25% acima, vermelho além. Sem meta: sem cor. */
export function semaforo(taxa: number | null | undefined, meta: number | null): 'verde' | 'amarelo' | 'vermelho' | null {
  if (meta == null || taxa == null) return null
  if (taxa <= meta) return 'verde'
  return taxa <= meta * 1.25 ? 'amarelo' : 'vermelho'
}

export function contar(casos: Caso[], chave: (c: Caso) => string): [string, number][] {
  const m = new Map<string, number>()
  for (const c of casos) {
    const k = chave(c) || '(não informado)'
    m.set(k, (m.get(k) ?? 0) + 1)
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1])
}

// Ponto e vírgula e BOM: abre direto no Excel em português. O apóstrofo evita
// que um texto do ERP seja lido como fórmula.
export function montarCsv(casos: Caso[], regras: Regra[], modulos: Record<string, string>): string {
  const cel = (v: unknown) => {
    let s = String(v ?? '')
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
    return `"${s.replace(/"/g, '""')}"`
  }
  const cab = ['Contrato', 'Cliente', 'Protocolo', 'Data do fato', 'Módulo', 'Regra', 'Evidência', 'Ação sugerida',
    'Severidade', 'Área responsável', 'Equipe', 'Cidade', 'Empresa', 'Segmento', 'Reincidente', 'Registro atrasado']
  const linhas = casos.map((c) => [c.contrato, c.cliente, c.protocolo, dataBR(c.data), modulos[c.modulo],
    regras.find((r) => r.id === c.regra)?.nome ?? c.regra, c.evidencia, c.acao, NOME_SEVERIDADE[c.severidade], c.area,
    c.equipe, c.cidade, c.empresa, c.segmento, c.reincidente ? 'Sim' : 'Não', c.atrasado ? 'Sim' : 'Não'])
  return '\uFEFF' + [cab, ...linhas].map((l) => l.map(cel).join(';')).join('\r\n')
}
