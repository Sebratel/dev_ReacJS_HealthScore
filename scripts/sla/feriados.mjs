// ─────────────────────────────────────────────────────────────────────────
// Feriados do horário útil do BKO (item M8, 06/11/2026).
//
// Cópia da parte CALCULADA de `server/src/feriados.js` do dashboard comercial
// (projeto SLA BKO): nacionais + Revolução Farroupilha (RS) + móveis da Páscoa.
// O cadastro de feriados municipais daquele dashboard (tela Configurações →
// Feriados) não existe aqui; se precisar, FERIADOS_EXTRAS no .env acrescenta
// datas (CSV, 'YYYY-MM-DD') e FERIADOS_REMOVIDOS tira (ponto facultativo).
// ─────────────────────────────────────────────────────────────────────────

const doisDigitos = (n) => String(n).padStart(2, '0')
const iso = (ano, mes, dia) => `${ano}-${doisDigitos(mes)}-${doisDigitos(dia)}`
const ISO = /^\d{4}-\d{2}-\d{2}$/

const somarDias = (isoData, dias) => {
  const d = new Date(`${isoData}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

/** Domingo de Páscoa (algoritmo gregoriano anônimo, Meeus/Jones/Butcher). */
export function pascoa(ano) {
  const a = ano % 19
  const b = Math.floor(ano / 100)
  const c = ano % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const mes = Math.floor((h + l - 7 * m + 114) / 31)
  const dia = ((h + l - 7 * m + 114) % 31) + 1
  return iso(ano, mes, dia)
}

/** Feriados nacionais + o estadual do RS de um ano. */
export function feriadosDoAno(ano) {
  const p = pascoa(ano)
  const lista = [
    iso(ano, 1, 1), somarDias(p, -48), somarDias(p, -47), somarDias(p, -2),
    iso(ano, 4, 21), iso(ano, 5, 1), somarDias(p, 60), iso(ano, 9, 7), iso(ano, 9, 20),
    iso(ano, 10, 12), iso(ano, 11, 2), iso(ano, 11, 15), iso(ano, 12, 25),
  ]
  // Consciência Negra: feriado nacional desde 2024 (Lei 14.759/2023)
  if (ano >= 2024) lista.push(iso(ano, 11, 20))
  return lista
}

const csv = (v) => String(v || '').split(',').map((s) => s.trim()).filter((s) => ISO.test(s))

/** Conjunto de datas 'YYYY-MM-DD' de feriado entre os anos de `de` e `ate`. */
export function conjuntoFeriados(de, ate) {
  const anoDe = Number(String(de).slice(0, 4))
  const anoAte = Number(String(ate).slice(0, 4)) || anoDe
  const s = new Set()
  for (let ano = anoDe; ano <= anoAte; ano += 1) for (const f of feriadosDoAno(ano)) s.add(f)
  for (const f of csv(process.env.FERIADOS_EXTRAS)) s.add(f)
  for (const f of csv(process.env.FERIADOS_REMOVIDOS)) s.delete(f)
  return s
}
