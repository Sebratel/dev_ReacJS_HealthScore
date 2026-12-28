// Regras de período do Painel de Exceções. Tudo no fuso de Brasília: o
// contêiner pode estar em UTC.
export const MES_TESTE = '2026-12'
export const PRIMEIRO_MES = MES_TESTE
export const DIA_FECHAMENTO = 2

export function hojeBrasilia(agora = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(agora).map((x) => [x.type, x.value]))
  return { data: `${p.year}-${p.month}-${p.day}`, mes: `${p.year}-${p.month}`, hora: Number(p.hour) }
}

export function somaMes(mes, n) {
  const [a, m] = mes.split('-').map(Number)
  const t = a * 12 + (m - 1) + n
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`
}

export const inicioDoMes = (mes) => `${mes}-01`
export const dataDeFechamento = (mes) => `${somaMes(mes, 1)}-${String(DIA_FECHAMENTO).padStart(2, '0')}`
export const mesValido = (mes) => typeof mes === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(mes)

/** 'fechado' quando a análise é feita a partir do dia 2 do mês seguinte. */
export const statusDaRodada = (mes, hoje) => (hoje >= dataDeFechamento(mes) ? 'fechado' : 'parcial')

/** Motivo para recusar a análise do mês, ou null se pode rodar. */
export function motivoRecusa(mes, registro, hoje) {
  if (!mesValido(mes)) return 'Mês inválido. Use AAAA-MM.'
  if (mes < PRIMEIRO_MES) return `O painel começa em ${PRIMEIRO_MES}.`
  if (mes > hoje.slice(0, 7)) return 'Mês ainda não começou.'
  // Mês oficial fechado não muda; o de teste pode ser refeito.
  if (registro?.status === 'fechado' && mes !== MES_TESTE) return 'Mês fechado: o resultado não muda mais.'
  return null
}

/** Meses que o agendador precisa rodar agora (carga inicial e fechamento). */
export function pendencias(meses, { data, mes, hora }) {
  const out = []
  if (mes >= PRIMEIRO_MES && !meses[MES_TESTE]) out.push(MES_TESTE)
  // Depois das 5h, para pegar o dia já com a carga da madrugada (3h) feita.
  for (let m = PRIMEIRO_MES; m < mes; m = somaMes(m, 1)) {
    if (out.includes(m) || meses[m]?.status === 'fechado') continue
    const venceu = data > dataDeFechamento(m) || (data === dataDeFechamento(m) && hora >= 5)
    if (venceu) out.push(m)
  }
  return out
}
