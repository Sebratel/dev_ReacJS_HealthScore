// ─────────────────────────────────────────────────────────────────────────
// Cache da config oficial: rápido sem ficar velho.
//
// getOfficialConfig() era readFileSync + JSON.parse a cada chamada — 20,9 ms
// e 2,3 MB de lixo por requisição, mais caro que calcular o dashboard inteiro
// com o cache de score quente. Agora o conteúdo é guardado e revalidado por
// mtime+tamanho do arquivo.
//
// O risco que isto troca é o oposto: servir config VELHA. Dois caminhos
// levariam a isso, e cada um tem o seu teste aqui:
//
//   1. a própria API grava (um admin publica pela tela) e lê em seguida
//      dentro do MESMO milissegundo, com um arquivo do mesmo tamanho — o
//      mtime não muda e a chave fica idêntica;
//   2. o OUTRO processo grava (a `api` e o `etl` montam o mesmo volume) e
//      este aqui precisa perceber, mesmo quando o tamanho não mudou.
//
// O caso 1 é forçado de propósito: o teste devolve o mtime ao valor anterior
// depois da gravação. Sem isso, o relógio avançaria sozinho entre as duas
// chamadas e o teste passaria mesmo com o defeito de volta.
// ─────────────────────────────────────────────────────────────────────────
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'
import { writeFileSync, readFileSync, statSync, utimesSync, rmSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const dir = mkdtempSync(join(tmpdir(), 'hs-cfg-'))
const arquivo = join(dir, 'official-config.json')
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const oficial = (pontos) => ({
  configs: {
    network: {
      indicators: {
        massive: { key: 'massive', label: 'Massivas', points: pontos },
      },
    },
  },
  thresholds: { excellent: 80 },
  updatedAt: '2026-12-01T10:00:00.000Z',
  updatedBy: { configs: 'quem@sebratel.com.br' },
})

beforeEach(() => {
  writeFileSync(arquivo, JSON.stringify(oficial(-10), null, 2) + '\n', 'utf8')
  process.env.OFFICIAL_CONFIG_PATH = arquivo
  vi.resetModules()
})

describe('cache da config oficial', () => {
  it('guarda: duas leituras seguidas devolvem o MESMO objeto', async () => {
    const { getOfficialConfig } = await import('./officialConfig.mjs')
    const a = getOfficialConfig()
    const b = getOfficialConfig()
    expect(a).not.toBeNull()
    expect(b).toBe(a) // mesma referência = não releu o arquivo
  })

  it('gravar pela tela invalida na hora, mesmo com mtime e tamanho iguais', async () => {
    const { getOfficialConfig, setOfficialConfigs } = await import('./officialConfig.mjs')

    // Instante em segundo cheio: o utimesSync arredonda para milissegundo, e
    // sem isso o mtime restaurado não bate com o original (que tem fração).
    const instante = new Date(Math.floor(Date.now() / 1000) * 1000)
    utimesSync(arquivo, instante, instante)

    expect(getOfficialConfig().configs.network.indicators.massive.points).toBe(-10)
    const antes = statSync(arquivo)

    setOfficialConfigs(oficial(-11).configs, 'quem@sebratel.com.br')

    // Força a colisão: mesmo mtime de antes da gravação.
    utimesSync(arquivo, instante, instante)
    const depois = statSync(arquivo)
    expect(depois.size).toBe(antes.size)       // mesma chave de cache...
    expect(depois.mtimeMs).toBe(antes.mtimeMs) // ...em mtime e tamanho

    // ...e ainda assim a leitura tem de trazer o valor novo.
    expect(getOfficialConfig().configs.network.indicators.massive.points).toBe(-11)
  })

  it('mudança feita por OUTRO processo é vista (mesmo tamanho, mtime novo)', async () => {
    const { getOfficialConfig } = await import('./officialConfig.mjs')
    expect(getOfficialConfig().configs.network.indicators.massive.points).toBe(-10)
    const antes = statSync(arquivo).size

    // O `etl` (ou um admin em outra réplica) grava direto no volume.
    writeFileSync(arquivo, JSON.stringify(oficial(-11), null, 2) + '\n', 'utf8')
    expect(statSync(arquivo).size).toBe(antes) // o tamanho não denuncia
    const agora = new Date(Date.now() + 2000)
    utimesSync(arquivo, agora, agora)

    expect(getOfficialConfig().configs.network.indicators.massive.points).toBe(-11)
  })

  it('o objeto guardado é congelado: mutar explode em vez de corromper todo mundo', async () => {
    const { getOfficialConfig } = await import('./officialConfig.mjs')
    const cfg = getOfficialConfig()
    expect(() => { cfg.configs.network.indicators.massive.points = 999 }).toThrow(TypeError)
    expect(getOfficialConfig().configs.network.indicators.massive.points).toBe(-10)
  })

  it('arquivo apagado devolve null e esquece o que estava guardado', async () => {
    const { getOfficialConfig } = await import('./officialConfig.mjs')
    expect(getOfficialConfig()).not.toBeNull()
    rmSync(arquivo)
    expect(getOfficialConfig()).toBeNull()
  })

  it('arquivo corrompido devolve null, não o conteúdo antigo', async () => {
    const { getOfficialConfig } = await import('./officialConfig.mjs')
    expect(getOfficialConfig()).not.toBeNull()
    writeFileSync(arquivo, '{ isto não é json', 'utf8')
    const agora = new Date(Date.now() + 2000)
    utimesSync(arquivo, agora, agora)
    expect(getOfficialConfig()).toBeNull()
  })
})
