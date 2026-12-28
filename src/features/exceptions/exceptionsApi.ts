import { apiFetch, ApiError } from '@/lib/apiClient'

export type Severidade = 'alta' | 'media' | 'baixa'

export interface Caso {
  chave: string; regra: string; modulo: string; contrato: string; cliente: string; protocolo: string
  data: string; evidencia: string; severidade: Severidade; area: string; acao: string
  equipe: string; cidade: string; empresa: string; segmento: string
  reincidente: boolean; atrasado?: boolean
}
export interface Regra {
  id: string; nome: string; criterio: string; campoData: string; modulos: string[]
  ativa: boolean; severidade: Severidade; area: string; acao: string; meta: number | null
  planos: { data: string; texto: string; autor: string }[]
}
export interface TemaManual { id: string; nome: string; modulo: string; quantidades: Record<string, number> }
export interface MesEvolucao {
  mes: string; medido: boolean; teste: boolean; status?: 'parcial' | 'fechado'
  porRegra?: Record<string, { qtd: number; taxa: number | null; versao: number }>
}
export interface Painel {
  mes: string; meses: string[]; podeRodar: boolean; pmo: boolean
  emExecucao: string | null
  ultimoErro: { mes: string; mensagem: string; em: string } | null
  registro: null | { status: 'parcial' | 'fechado'; teste: boolean; geradoEm: string; geradoPor: string; casos: Caso[] }
  evolucao: MesEvolucao[]
  regras: Regra[]
  manuais: TemaManual[]
  modulos: Record<string, string>
}

async function chamar<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await apiFetch(path, body === undefined ? { method } : {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, json?.error || 'Não foi possível concluir a operação.')
  return json as T
}

export const buscarPainel = (mes: string) => chamar<Painel>(`/api/excecoes?mes=${mes}`)
export const rodarAnalise = (mes: string) => chamar('/api/excecoes/rodar', 'POST', { mes })
export const salvarRegra = (id: string, dados: Partial<Regra>) => chamar(`/api/excecoes/regras/${id}`, 'PUT', dados)
export const registrarAcao = (id: string, data: string, texto: string) => chamar(`/api/excecoes/regras/${id}/planos`, 'POST', { data, texto })
export const criarTema = (nome: string, modulo: string) => chamar('/api/excecoes/manuais', 'POST', { nome, modulo })
export const salvarQuantidade = (id: string, mes: string, quantidade: string) => chamar(`/api/excecoes/manuais/${id}`, 'PUT', { mes, quantidade })
