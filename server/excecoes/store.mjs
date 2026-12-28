// Persistência do painel em JSON no volume (data/ está no .gitignore: tem nome
// de cliente e não pode ir para o repositório). Gravação atômica.
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const aqui = dirname(fileURLToPath(import.meta.url))
export const caminho = () => (process.env.EXCECOES_PATH
  ? resolve(process.env.EXCECOES_PATH)
  : resolve(aqui, '../../data/excecoes.json'))

export const vazio = () => ({ meses: {}, regras: {}, planos: {}, manuais: [] })

export function ler() {
  if (!existsSync(caminho())) return vazio()
  // Arquivo corrompido lança erro de propósito: seguir com "vazio" apagaria o
  // histórico na próxima gravação.
  return { ...vazio(), ...JSON.parse(readFileSync(caminho(), 'utf8')) }
}

export function gravar(estado) {
  const alvo = caminho()
  mkdirSync(dirname(alvo), { recursive: true })
  writeFileSync(`${alvo}.tmp`, JSON.stringify(estado), 'utf8')
  renameSync(`${alvo}.tmp`, alvo)
}
