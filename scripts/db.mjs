// Conexão PostgreSQL (base ELLEVEN) — usada pelos scripts de ETL.
// Lê credenciais do .env; nunca imprime a senha.
import 'dotenv/config'
import pg from 'pg'

const { Pool } = pg

export function makePool(opts = {}) {
  const required = ['DB_ELLEVEN_HOST', 'DB_ELLEVEN_DATABASE', 'DB_ELLEVEN_USER', 'DB_ELLEVEN_PASSWORD']
  const missing = required.filter((k) => !process.env[k])
  if (missing.length) {
    throw new Error(`Variáveis ausentes no .env: ${missing.join(', ')}`)
  }
  return new Pool({
    host: process.env.DB_ELLEVEN_HOST,
    port: Number(process.env.DB_ELLEVEN_PORT) || 5432,
    database: process.env.DB_ELLEVEN_DATABASE,
    user: process.env.DB_ELLEVEN_USER,
    password: process.env.DB_ELLEVEN_PASSWORD,
    // SSL relaxado — alterado automaticamente pelo runner se o servidor exigir
    ssl: process.env.DB_ELLEVEN_SSL === 'true' ? { rejectUnauthorized: false } : false,
    // Prazo para CONSEGUIR uma conexão — no pg isso inclui a espera na fila do
    // pool (10 conexões). Na carga completa ~18 queries saem juntas e as do fim
    // da fila esperam as primeiras terminarem; com 15 s elas falhavam quando o
    // banco estava mais lento (23/11/2026: improdutivas zeradas e a carga
    // abortada). O padrão segue 15 s para os scripts curtos; a carga passa um
    // prazo maior (DB_ELLEVEN_QUEUE_TIMEOUT_MS).
    connectionTimeoutMillis: opts.connectionTimeoutMillis ?? 15000,
    // Limite de execução de UMA consulta. 120 s nos scripts curtos; a carga passa mais.
    statement_timeout: opts.statementTimeoutMillis ?? 120000,
  })
}
