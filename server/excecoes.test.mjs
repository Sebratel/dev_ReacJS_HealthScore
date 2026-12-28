import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pendencias, motivoRecusa, statusDaRodada, somaMes, hojeBrasilia } from './excecoes/periodo.mjs'
import { montarCasos, separarDoMes, marcarReincidencia } from './excecoes/analise.mjs'
import { rodarAnalise } from './excecoes/servico.mjs'
import { montarPainel, ehPmo } from './excecoes/rotas.mjs'
import { ler } from './excecoes/store.mjs'
import { sqlImprodutivas, sqlPedidoMesmoDia, sqlBase } from './excecoes/queries.mjs'
import { checkReadOnly } from '../scripts/queries/guard.mjs'

const linha = (o) => ({
  assignment_id: 1, protocolo: '100', contrato: '10', cliente: 'Cliente Exemplo', cidade: 'Canoas',
  equipe: 'Equipe Field Service', insignia_id: null, tem_internet: true, tem_telefonia: false,
  data_fato: '2026-12-10', codigo: 'OPER.002', ...o,
})
const consulta = (field = [], installation = [], pedido = []) => async () => (
  { improdutivas: { field, installation }, pedido, base: { field: 200, installation: 100 } }
)

beforeEach(() => { process.env.EXCECOES_PATH = join(mkdtempSync(join(tmpdir(), 'exc-')), 'e.json') })

describe('período', () => {
  it('usa o fuso de Brasília', () => {
    expect(hojeBrasilia(new Date('2027-01-01T01:00:00Z')).data).toBe('2026-12-31')
  })
  it('fecha só a partir do dia 2', () => {
    expect(somaMes('2026-12', 1)).toBe('2027-01')
    expect(statusDaRodada('2026-12', '2027-01-01')).toBe('parcial')
    expect(statusDaRodada('2026-12', '2027-01-02')).toBe('fechado')
  })
  it('mês oficial fechado não roda de novo; o de teste roda', () => {
    expect(motivoRecusa('2027-01', { status: 'fechado' }, '2027-02-10')).toMatch(/fechado/)
    expect(motivoRecusa('2026-12', { status: 'fechado' }, '2027-02-10')).toBeNull()
    expect(motivoRecusa('2026-11', undefined, '2027-02-10')).toBeTruthy()
  })
  it('carrega dezembro e fecha o mês anterior no dia 2', () => {
    expect(pendencias({}, { data: '2026-12-24', mes: '2026-12', hora: 10 })).toEqual(['2026-12'])
    const meses = { '2026-12': { status: 'parcial' } }
    expect(pendencias(meses, { data: '2027-01-02', mes: '2027-01', hora: 3 })).toEqual([])
    expect(pendencias(meses, { data: '2027-01-02', mes: '2027-01', hora: 6 })).toEqual(['2026-12'])
  })
})

describe('regras', () => {
  it('classifica pelos códigos e pelo módulo', () => {
    const casos = montarCasos({ improdutivas: {
      field: [linha({ codigo: 'INST.001' }), linha({ codigo: '2.015', protocolo: '101' })],
      installation: [linha({ codigo: 'MAN.013' })],
    } })
    expect(casos.map((c) => `${c.regra}:${c.modulo}`).sort()).toEqual(['EXC02:field', 'EXC03:field', 'EXC03:installation', 'EXC05:installation'])
  })
  it('regra desligada não gera caso', () => {
    expect(montarCasos({ improdutivas: { field: [linha()] } }, { EXC04: { ativa: false } })).toEqual([])
  })
  it('registro atrasado só de mês oficial fechado', () => {
    const [velho] = montarCasos({ improdutivas: { field: [linha({ data_fato: '2027-01-30' })] } })
    const fechado = { status: 'fechado', regrasMedidas: { EXC04: 1 }, casos: [] }
    expect(separarDoMes([velho], '2027-02', { '2027-01': fechado })[0].atrasado).toBe(true)
    expect(separarDoMes([velho], '2027-02', { '2027-01': { ...fechado, casos: [velho] } })).toEqual([])
    expect(separarDoMes([velho], '2027-02', { '2027-01': { ...fechado, status: 'parcial' } })).toEqual([])
  })
  it('marca reincidência dentro de 90 dias', () => {
    const [a, b] = montarCasos({ improdutivas: { field: [linha(), linha({ protocolo: '101', data_fato: '2026-12-15' })] } })
    expect(marcarReincidencia([a, b], []).map((c) => c.reincidente)).toEqual([false, true])
  })
})

describe('análise e painel', () => {
  const agora = new Date('2026-12-24T13:00:00Z')

  it('rodar de novo atualiza o mês sem duplicar', async () => {
    const consultar = consulta([linha(), linha()])
    await rodarAnalise('2026-12', 'pmo@sebratel.com.br', { consultar, agora })
    await rodarAnalise('2026-12', 'pmo@sebratel.com.br', { consultar, agora })
    const painel = montarPainel(ler(), '2026-12', '2026-12-24')
    expect(painel.registro.casos).toHaveLength(1)
    expect(painel.registro.status).toBe('parcial')
    expect(painel.evolucao[0].porRegra.EXC04).toMatchObject({ qtd: 1, taxa: (1 * 100) / 300 })
  })
  it('não perde o histórico quando a consulta falha', async () => {
    await rodarAnalise('2026-12', 'x', { consultar: consulta([linha()]), agora })
    await expect(rodarAnalise('2026-12', 'x', { consultar: async () => { throw new Error('sem banco') }, agora })).rejects.toThrow('sem banco')
    expect(ler().meses['2026-12'].casos).toHaveLength(1)
  })
  it('PMO ou admin', () => {
    process.env.PMO_EMAILS = 'pmo@sebratel.com.br'
    expect(ehPmo({ email: 'PMO@sebratel.com.br', role: 'viewer' })).toBe(true)
    expect(ehPmo({ email: 'x@sebratel.com.br', role: 'power_user' })).toBe(false)
    expect(ehPmo({ email: 'x@sebratel.com.br', role: 'admin' })).toBe(true)
  })
})

describe('consultas', () => {
  it('são somente leitura', () => {
    for (const sql of [sqlImprodutivas('field'), sqlImprodutivas('installation'), sqlPedidoMesmoDia(), sqlBase('field'), sqlBase('installation')]) {
      expect(checkReadOnly(sql)).toEqual({ ok: true })
    }
  })
})
