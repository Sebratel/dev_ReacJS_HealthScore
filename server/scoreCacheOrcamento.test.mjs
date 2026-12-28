// ─────────────────────────────────────────────────────────────────────────
// O cache de score é limitado por BYTES, não por número de entradas.
//
// Era `SCORE_CACHE_LIMIT = 24`. A 86 mil contratos uma entrada pesa de 28 a
// 200 MB (medido em 21/12/2026), então contar entradas permitia alguns GB:
// o "limite" não limitava nada, e o container morria de OOM sem log.
//
// Dois comportamentos têm de valer juntos, e cada um tem teste aqui:
//   1. o total guardado nunca passa do orçamento;
//   2. o despejo é por MENOS USADO RECENTEMENTE, não por ordem de chegada.
//      Importa porque quem alterna entre o dashboard e a Previsão tem working
//      set maior que o orçamento — com FIFO, despejaria justamente a aba para
//      a qual a pessoa vai voltar.
//
// O teste mede o tamanho real de uma entrada antes de afirmar qualquer coisa
// (ver "premissa"): se os contratos sintéticos ficarem pequenos demais, nada
// despejaria e os outros testes passariam sem testar nada.
// ─────────────────────────────────────────────────────────────────────────
import { describe, it, expect, beforeEach, vi } from 'vitest'

const ORCAMENTO_MB = 1

// Contrato com histórico de fatura: sem isso a engine financeira não pontua
// ninguém, a população sai vazia e o teste vira vácuo.
const base = {
  personId: '1000', name: 'Contrato', clientGender: '(sem gênero)', clientBirth: null,
  seller: '(sem vendedor)', sellerGender: '(sem gênero)', sellerBirth: null, sellerAdmitted: null,
  contractDate: '2024-01-01', cancellationDate: null,
  plan: 'Plano', monthlyValue: 100, paymentForm: 'Boleto', city: 'Cidade', neighborhood: 'Bairro',
  onTimeInvoices: 12, lateInvoices: 0, overdueInvoices: 0, totalInvoices: 12,
  renegotiations: 0, trustReleases: 0, equipment: [], onuStatusCounts: {},
  finWorstLateDays: 45, finWorstLateKey: 'a45p', finOnTimeKey: null,
  finInvoices: 12, finRenegKey: 'nunca', finTrustKey: 'nunca',
}
// Coortes com ids distintos — a impressão digital da coorte entra na chave.
const coorte = (marca, n = 250) =>
  Array.from({ length: n }, (_, i) => ({ ...base, clientId: `${marca}-${i}`, contractNumber: `${marca}-${i}` }))

let engines, cfg
beforeEach(async () => {
  process.env.SCORE_CACHE_MB = String(ORCAMENTO_MB)
  process.env.SNAPSHOT_PATH = '/nao-existe/snapshot.data'  // a base vem por argumento
  vi.resetModules()
  engines = await import('./engines.mjs')
  const { withDefaults } = await import('./engineDefaults.mjs')
  cfg = withDefaults(null)
})

const pontuar = (marca, n) => engines.scoreEngineAllClients('financial', { clients: coorte(marca, n), config: cfg.financial })

describe('orçamento do cache de score', () => {
  it('premissa: uma entrada ocupa entre 1/5 e 1/2 do orçamento', () => {
    pontuar('A')
    const st = engines.scoreCacheStats()
    expect(st.entradas).toBe(1)
    // Se isto quebrar, os testes abaixo deixam de exercitar o despejo — e
    // passariam em silêncio, que é exatamente o modo de falhar que importa.
    expect(st.usadoMb).toBeGreaterThan(st.orcamentoMb / 5)
    expect(st.usadoMb).toBeLessThan(st.orcamentoMb / 2)
  })

  it('o total guardado nunca passa do orçamento', () => {
    for (const marca of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']) {
      pontuar(marca)
      const st = engines.scoreCacheStats()
      expect(st.usadoMb).toBeLessThanOrEqual(st.orcamentoMb)
    }
    const fim = engines.scoreCacheStats()
    expect(fim.despejos).toBeGreaterThan(0)   // houve despejo de verdade
    expect(fim.entradas).toBeLessThan(8)
  })

  it('despeja o menos USADO recentemente, não o mais antigo (LRU, não FIFO)', () => {
    pontuar('A'); pontuar('B'); pontuar('C')
    expect(engines.scoreCacheStats().entradas).toBe(3)

    pontuar('A')                               // A volta a ser o mais recente
    expect(engines.scoreCacheStats().acertos).toBe(1)

    pontuar('D')                               // força um despejo
    const depois = engines.scoreCacheStats()
    expect(depois.despejos).toBeGreaterThan(0)

    // A tem de continuar no cache (acerto); B é quem saiu (erro).
    const antesA = engines.scoreCacheStats().acertos
    pontuar('A')
    expect(engines.scoreCacheStats().acertos).toBe(antesA + 1)

    const antesB = engines.scoreCacheStats().erros
    pontuar('B')
    expect(engines.scoreCacheStats().erros).toBe(antesB + 1)
  })

  it('acerto não recontabiliza bytes: repetir a mesma coorte não incha', () => {
    pontuar('A')
    const depoisDoPrimeiro = engines.scoreCacheStats()
    for (let i = 0; i < 5; i++) pontuar('A')
    const fim = engines.scoreCacheStats()
    expect(fim.entradas).toBe(depoisDoPrimeiro.entradas)
    expect(fim.usadoMb).toBe(depoisDoPrimeiro.usadoMb)
    expect(fim.acertos).toBe(5)
  })

  it('o custo acompanha o tamanho da coorte', () => {
    pontuar('P', 100)
    const pequena = engines.scoreCacheStats().usadoMb
    vi.resetModules()
    return import('./engines.mjs').then(async (e2) => {
      const { withDefaults } = await import('./engineDefaults.mjs')
      e2.scoreEngineAllClients('financial', { clients: coorte('G', 400), config: withDefaults(null).financial })
      expect(e2.scoreCacheStats().usadoMb).toBeGreaterThan(pequena)
    })
  })

  it('entrada maior que o orçamento inteiro é guardada sem travar', () => {
    const scores = pontuar('ENORME', 4000)   // sozinha estoura 1 MB
    expect(scores.length).toBeGreaterThan(0) // devolveu o resultado
    const st = engines.scoreCacheStats()
    expect(st.entradas).toBe(1)              // despejou todo o resto
    expect(st.usadoMb).toBeGreaterThan(st.orcamentoMb)
  })
})
