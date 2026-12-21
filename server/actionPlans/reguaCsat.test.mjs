// ─────────────────────────────────────────────────────────────────────────
// Régua de DETRATOR: "quem avaliou mal a URA nos últimos N dias".
//
// A pesquisa alcança ~2% da base, então a régua tem de ser ESTREITA de
// propósito. Dois jeitos de ela estar errada e ninguém notar:
//   • solta demais — quem não respondeu, ou respondeu bem, entra no plano e
//     a equipe liga para quem está satisfeito;
//   • apertada demais — a janela não funciona e a régua devolve sempre os
//     mesmos, inclusive avaliações de meses atrás.
// Os dois têm teste aqui, e o primeiro caso é o perigoso: contrato SEM CSAT
// não pode entrar nunca.
// ─────────────────────────────────────────────────────────────────────────
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'
import { writeFileSync, rmSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const dir = mkdtempSync(join(tmpdir(), 'hs-csat-'))
const snap = join(dir, 'snapshot.data')
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const diasAtras = (n) => new Date(Date.now() - n * 86400000).toISOString()

const base = {
  personId: '1000', name: 'Contrato',
  clientGender: '(sem gênero)', clientBirth: null,
  seller: '(sem vendedor)', sellerGender: '(sem gênero)', sellerBirth: null, sellerAdmitted: null,
  contractDate: '2024-01-01', cancellationDate: null,
  plan: 'Plano', monthlyValue: 100, paymentForm: 'Boleto',
  city: 'Cidade', neighborhood: 'Bairro',
  onTimeInvoices: 0, lateInvoices: 0, overdueInvoices: 0, totalInvoices: 0,
  renegotiations: 0, trustReleases: 0, equipment: [], onuStatusCounts: {},
  protocolCount: 0, scheduleCount: 0, slaLateCount: 0, avgSlaDays: 0, reasons: [], technicians: [],
  installProtocols: 0, installScheduleCount: 0, installSlaLateCount: 0, installAvgSlaDays: 0,
  installSaleToScheduleDays: 0, installTechnicians: [],
  // A engine de Relacionamento só pontua quem tem protocolo (relProtocolCount > 0).
  // Sem isto a população sai vazia e o teste inteiro vira vácuo.
  relProtocolCount: 2, relRecurrenceDays: 0, relAvgOverageHours: 0, relCancelThreats: 0,
  relTypes: [], relAttendants: [],
  netSite: '', netConcentrator: '', netAccessPoint: '', netSplitter: '', netSplitterCode: '',
  netSlot: '', netPon: '', netMassiveCount: 0, netAvgOfflineMin: 0, netAvgOverageMin: 0,
  csatUltimaNota: null, csatUltimaEm: null, csatRespostas: 0, csatDetratoras: 0,
  csatTelefoneCompartilhado: false,
}
const c = (id, extra = {}) => ({ ...base, ...extra, clientId: id, contractNumber: id })

const contratos = [
  c('D-1', { csatUltimaNota: 1, csatUltimaEm: diasAtras(5), csatRespostas: 1, csatDetratoras: 1 }),
  c('D-2', { csatUltimaNota: 2, csatUltimaEm: diasAtras(20), csatRespostas: 1, csatDetratoras: 1, csatTelefoneCompartilhado: true }),
  c('OK-3', { csatUltimaNota: 5, csatUltimaEm: diasAtras(5), csatRespostas: 1 }),
  c('VELHO-4', { csatUltimaNota: 1, csatUltimaEm: diasAtras(90), csatRespostas: 1, csatDetratoras: 1 }),
  c('SEM-5'),
  c('SEMDATA-6', { csatUltimaNota: 1, csatUltimaEm: null, csatRespostas: 1, csatDetratoras: 1 }),
]

let selecionarPorRegua
beforeEach(async () => {
  writeFileSync(snap, JSON.stringify({ clients: contratos, monthly: [], meta: { coverage: 'teste' } }), 'utf8')
  process.env.SNAPSHOT_PATH = snap
  delete process.env.OFFICIAL_CONFIG_PATH   // sem oficial, valem os defaults do código
  vi.resetModules()
  ;({ selecionarPorRegua } = await import('./runner.mjs'))
})

const ids = (r) => r.selecionados.map((s) => s.contratoId).sort()

describe('régua de detrator (CSAT)', () => {
  it('premissa: sem a régua de CSAT, os 6 contratos entram', () => {
    // Se isto quebrar, os testes abaixo deixam de provar que é o CSAT que
    // filtra — passariam com a régua devolvendo vazio por outro motivo.
    expect(ids(selecionarPorRegua('relationship', {}))).toEqual(
      ['D-1', 'D-2', 'OK-3', 'SEM-5', 'SEMDATA-6', 'VELHO-4'],
    )
  })

  it('nota 1-2 nos últimos 30 dias pega só os dois detratores recentes', () => {
    const r = selecionarPorRegua('relationship', { csat: { notaMax: 2, diasMax: 30 } })
    expect(ids(r)).toEqual(['D-1', 'D-2'])
    expect(r.casaram).toBe(2)
  })

  it('quem NÃO respondeu nunca entra', () => {
    const r = selecionarPorRegua('relationship', { csat: { notaMax: 5, diasMax: 365 } })
    expect(ids(r)).not.toContain('SEM-5')
  })

  it('a janela de dias funciona: avaliação de 90 dias fica fora de 30 e dentro de 180', () => {
    expect(ids(selecionarPorRegua('relationship', { csat: { notaMax: 2, diasMax: 30 } })))
      .not.toContain('VELHO-4')
    expect(ids(selecionarPorRegua('relationship', { csat: { notaMax: 2, diasMax: 180 } })))
      .toContain('VELHO-4')
  })

  it('nota sem data fica de fora: não dá para dizer que está na janela', () => {
    const r = selecionarPorRegua('relationship', { csat: { notaMax: 2, diasMax: 30 } })
    expect(ids(r)).not.toContain('SEMDATA-6')
  })

  it('sem janela, a data deixa de importar mas a nota não', () => {
    const r = selecionarPorRegua('relationship', { csat: { notaMax: 2 } })
    expect(ids(r)).toEqual(['D-1', 'D-2', 'SEMDATA-6', 'VELHO-4'])
  })

  it('quem avaliou BEM nunca entra numa régua de detrator', () => {
    const r = selecionarPorRegua('relationship', { csat: { notaMax: 2, diasMax: 365 } })
    expect(ids(r)).not.toContain('OK-3')
  })

  it('a seleção leva a nota e a marca de telefone dividido para quem vai ligar', () => {
    const r = selecionarPorRegua('relationship', { csat: { notaMax: 2, diasMax: 30 } })
    const d2 = r.selecionados.find((s) => s.contratoId === 'D-2')
    expect(d2.csatNota).toBe(2)
    expect(d2.csatEm).toBeTruthy()
    expect(d2.csatCompartilhado).toBe(true)
    expect(r.selecionados.find((s) => s.contratoId === 'D-1').csatCompartilhado).toBe(false)
  })

  it('sem régua de CSAT, a seleção não carrega campos de CSAT (payload enxuto)', () => {
    const r = selecionarPorRegua('relationship', {})
    expect(r.selecionados[0]).not.toHaveProperty('csatNota')
  })

  it('combina com os outros cortes em vez de substituí-los', () => {
    const r = selecionarPorRegua('relationship', { csat: { notaMax: 2, diasMax: 30 }, cidade: 'Outra' })
    expect(r.casaram).toBe(0)
  })
})
