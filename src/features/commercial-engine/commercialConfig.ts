import type {
  CommercialEngineConfig,
  CommercialIndicatorConfig,
  CommercialIndicatorKey,
} from '@/types'

export const COMMERCIAL_INDICATOR_ORDER: CommercialIndicatorKey[] = [
  'seller', 'plan', 'planValue', 'contractAge', 'city', 'neighborhood',
  'clientAge', 'sellerAge', 'clientGender', 'sellerGender', 'sellerTenure', 'contractType', 'saleChannel', 'personType',
]

// ─── C1 (decidido em 09/11/2026): bairro é chave CIDADE + BAIRRO ─────────
// O nome do bairro se repete entre cidades ("Centro" existe em 13 cidades da
// base; "São José" em 5) — com a chave só pelo nome, todas dividiam a mesma
// nota. As fallbacks são as do ETL (cidade 'Não informado', bairro '(s/ bairro)').
export const HOOD_SEP = ' · '
export const hoodKey = (city: string | null | undefined, neighborhood: string | null | undefined) =>
  `${(city || '').trim() || 'Não informado'}${HOOD_SEP}${(neighborhood || '').trim() || '(s/ bairro)'}`
// ─── D6-3 (decidido em 25/12/2026): amostra mínima de Cidade e Bairro ─────
// Cidade ou bairro com menos de MIN_AREA_CLIENTS clientes ativos (titulares
// distintos) não é avaliado: não pontua, mesmo que tenha nota no Configurar, e
// a Pontuação Sugerida não sugere nota para ele. Conta-se sobre a base ativa
// inteira, não sobre o recorte de filtros da tela, para a nota não mudar com
// o filtro. Substitui a proposta de teto conjunto de ±15 do D6.
export const MIN_AREA_CLIENTS = 100
export interface AreaEligibility { cities: Set<string>; hoods: Set<string> }
// Titular = personId (people.id); clientId no snapshot é o nº do contrato.
export const titularOf = (c: { clientId: string | number; personId?: string | number | null }) => String(c.personId ?? c.clientId)
export function areaEligibility(clients: { clientId: string | number; personId?: string | number | null; city?: string | null; neighborhood?: string | null }[]): AreaEligibility {
  const porCidade = new Map<string, Set<string>>()
  const porBairro = new Map<string, Set<string>>()
  const add = (m: Map<string, Set<string>>, k: string, id: string) => {
    let s = m.get(k)
    if (!s) { s = new Set(); m.set(k, s) }
    s.add(id)
  }
  for (const c of clients) {
    const id = titularOf(c)
    if (c.city) add(porCidade, c.city, id)
    if (c.neighborhood) add(porBairro, hoodKey(c.city, c.neighborhood), id)
  }
  const elegiveis = (m: Map<string, Set<string>>) => new Set([...m].filter(([, s]) => s.size >= MIN_AREA_CLIENTS).map(([k]) => k))
  return { cities: elegiveis(porCidade), hoods: elegiveis(porBairro) }
}
export const cityOfHoodKey = (key: string) => {
  const i = key.indexOf(HOOD_SEP)
  return i < 0 ? '' : key.slice(0, i)
}

// ─── C3 (decidido em 09/11/2026): cortesia × pagante ─────────────────────
// Contrato de cortesia (tipo de contrato não faturado, ver NON_BILLED_CONTRACT_TYPES
// no registro de queries) já entra com receita zero; aqui vira índice próprio,
// começando em 0 — a Pontuação Sugerida (lift) mostra se ele cancela mais ou menos.
export const contractTypeKey = (c: { notBilled?: boolean }) => (c.notBilled ? 'cortesia' : 'pagante')

// ─── C6 (decidido em 09/11/2026): canal de venda ─────────────────────────
// Fonte: setor do VENDEDOR 1 do contrato no CRM (people_crm_informations →
// industry_sectors), a mesma do projeto SLA BKO. Quatro canais; setor vazio ou
// fora da lista vira "sem canal" (o ETL loga os setores encontrados). Ressalva:
// é o vendedor que está no contrato HOJE — se ele mudar depois da venda (ex.:
// serviço acrescentado por outro vendedor), o canal muda junto.
export const SALE_CHANNELS = [
  { key: 'externo', label: 'Externo (Vendedor Externo)' },
  { key: 'interno', label: 'Interno (Vendedor Interno)' },
  { key: 'corporativo', label: 'Corporativo' },
  { key: 'sem canal', label: 'Sem canal (vendedor sem setor)' },
]
// ─── C4 / D7 (decidido em 09/11/2026): pessoa física × jurídica ───────────
// Só o TIPO entra no snapshot; o CPF/CNPJ continua fora (LGPD). Regra pelo nº
// de dígitos do documento: até 11 = PF (CPF), 12 a 14 = PJ (CNPJ); vazio = sem dado.
export function personTypeOf(doc: string | null | undefined): 'pf' | 'pj' | undefined {
  const n = String(doc ?? '').replace(/\D/g, '').length
  if (!n) return undefined
  return n <= 11 ? 'pf' : n <= 14 ? 'pj' : undefined
}
export const PERSON_TYPES = [
  { key: 'pf', label: 'Pessoa física (CPF)' },
  { key: 'pj', label: 'Pessoa jurídica (CNPJ)' },
]

export function saleChannelKey(sector: string | null | undefined): string {
  const t = (sector || '').trim().toLowerCase()
  if (t === 'vendedor externo') return 'externo'
  if (t === 'vendedor interno') return 'interno'
  if (t === 'corporativo') return 'corporativo'
  return 'sem canal'
}

// Mapeia o código de gênero do banco para rótulo (1 = Masculino, 2 = Feminino — ajustável)
export const GENDER_LABELS: Record<string, string> = { '1': 'Masculino', '2': 'Feminino' }
export function genderLabel(code: string): string {
  return GENDER_LABELS[code] ?? (code === '(sem gênero)' ? 'Não informado' : code)
}

// Faixas de idade de pessoas (cliente e vendedor)
export const PERSON_AGE_RANGES: { key: string; label: string; maxAge: number }[] = [
  { key: '<=25', label: 'Até 25 anos', maxAge: 26 },
  { key: '26-35', label: '26 a 35 anos', maxAge: 36 },
  { key: '36-45', label: '36 a 45 anos', maxAge: 46 },
  { key: '46-60', label: '46 a 60 anos', maxAge: 61 },
  { key: '60+', label: '60+ anos', maxAge: Infinity },
]
export function personAgeBucket(age: number): { key: string; label: string } {
  const r = PERSON_AGE_RANGES.find((x) => age < x.maxAge) ?? PERSON_AGE_RANGES[PERSON_AGE_RANGES.length - 1]
  return { key: r.key, label: r.label }
}

// Faixas de tempo de casa do vendedor (em meses desde a criação do usuário)
export const SELLER_TENURE_RANGES: { key: string; label: string; maxMonths: number }[] = [
  { key: '0-6m', label: '0 a 6 meses', maxMonths: 6 },
  { key: '6-12m', label: '6 a 12 meses', maxMonths: 12 },
  { key: '1-2y', label: '1 a 2 anos', maxMonths: 24 },
  { key: '2-5y', label: '2 a 5 anos', maxMonths: 60 },
  { key: '5y+', label: '5+ anos', maxMonths: Infinity },
]
export function sellerTenureBucket(months: number): { key: string; label: string } {
  const r = SELLER_TENURE_RANGES.find((x) => months < x.maxMonths) ?? SELLER_TENURE_RANGES[SELLER_TENURE_RANGES.length - 1]
  return { key: r.key, label: r.label }
}

// Faixas fixas de tempo de contrato, MÊS A MÊS até 36+ (COM-02, PMO 25/12/2026).
// O mês é o de vida do contrato em meses completos desde a criação (o "LF" do
// estudo de Lifetime do D6): 0 a 1 mês = LF 0, 1 a 2 meses = LF 1 ... 36+.
// defaultPoints = sugestão para a PMO revisar, tirada do estudo de Lifetime
// (risco mensal de cancelar por fase de vida, coorte 2022–2023, D6 Comercial):
// LF 0–1 risco baixo (0); pico no LF 2–3 (−20); cai até o LF 10; volta a subir
// na renovação (LF 11–12, −10); estável e protetor depois de 23 meses.
// Chaves novas (lf0 … lf36+): a nota gravada na régua antiga (0-3m, 3-6m…) não
// cai nas faixas novas — o merge descarta faixa fixa que saiu do código.
const LF_STUDY_POINTS = (lf: number): number =>
  lf <= 1 ? 0
    : lf <= 3 ? -20
    : lf === 4 ? -15
    : lf <= 6 ? -10
    : lf <= 10 ? -5
    : lf <= 12 ? -10
    : lf <= 16 ? -5
    : lf <= 22 ? 0
    : lf <= 29 ? 4
    : lf <= 35 ? 7
    : 8
export const CONTRACT_AGE_MAX_MONTH = 36
export const CONTRACT_AGE_RANGES: { key: string; label: string; maxMonths: number; defaultPoints: number }[] = [
  ...Array.from({ length: CONTRACT_AGE_MAX_MONTH }, (_, m) => ({
    key: `lf${m}`,
    label: m === 0 ? '0 a 1 mês' : `${m} a ${m + 1} meses`,
    maxMonths: m + 1,
    defaultPoints: LF_STUDY_POINTS(m),
  })),
  { key: `lf${CONTRACT_AGE_MAX_MONTH}+`, label: `${CONTRACT_AGE_MAX_MONTH} meses ou mais`, maxMonths: Infinity, defaultPoints: LF_STUDY_POINTS(CONTRACT_AGE_MAX_MONTH) },
]

// Retorna a faixa de tempo de contrato para uma quantidade de meses
export function contractAgeBucket(months: number): { key: string; label: string } {
  const r = CONTRACT_AGE_RANGES.find((x) => months < x.maxMonths) ?? CONTRACT_AGE_RANGES[CONTRACT_AGE_RANGES.length - 1]
  return { key: r.key, label: r.label }
}

// Configuração padrão. Índices dinâmicos (vendedor/plano/valor/cidade/bairro)
// começam vazios e são sincronizados do banco em runtime (store.syncCommercialLists).
// "Tempo de contrato" tem faixas fixas. Pontuação padrão 0 — você define no modal.
export const DEFAULT_COMMERCIAL_CONFIG: CommercialEngineConfig = {
  indicators: {
    seller: {
      key: 'seller', label: 'Vendedor', dynamic: true, mode: 'manual', indices: [],
      description: 'Pontuação por vendedor responsável pelo contrato.',
      query: 'SELECT p2.name, count(*) FROM contracts c JOIN people p2 ON p2.id = c.seller_1_id GROUP BY p2.name;',
    },
    plan: {
      key: 'plan', label: 'Plano', dynamic: true, mode: 'manual', indices: [],
      description: 'Pontuação por plano contratado.',
      query: 'SELECT sp.title, count(*) FROM service_products sp ... GROUP BY sp.title;',
    },
    planValue: {
      key: 'planValue', label: 'Valor do Plano', dynamic: true, mode: 'manual', indices: [],
      description: 'Pontuação por valor mensal do plano.',
      query: 'SELECT sp.selling_price, count(*) FROM service_products sp ... GROUP BY sp.selling_price;',
    },
    contractAge: {
      key: 'contractAge', label: 'Tempo de Contrato', dynamic: false, mode: 'manual',
      description: 'Pontuação por mês de vida do contrato (meses completos desde a criação), de 0 a 1 mês até 36 meses ou mais. Pontos padrão = sugestão do estudo de Lifetime (D6); a PMO revisa.',
      indices: CONTRACT_AGE_RANGES.map((r) => ({ key: r.key, label: r.label, points: r.defaultPoints })),
      query: "SELECT c.created FROM contracts c WHERE c.id = :contractId;",
    },
    city: {
      key: 'city', label: 'Cidade', dynamic: true, mode: 'manual', indices: [],
      description: 'Pontuação por cidade do contrato (endereço da conexão). Cidade com menos de 100 clientes ativos não é avaliada (D6-3).',
      query: 'SELECT ac.city, count(*) FROM authentication_contracts ac GROUP BY ac.city;',
    },
    neighborhood: {
      key: 'neighborhood', label: 'Bairro', dynamic: true, mode: 'manual', indices: [],
      description: 'Pontuação por bairro do cliente. Cada bairro vale por cidade ("Cidade · Bairro"): bairros com o mesmo nome em cidades diferentes têm nota própria. Bairro com menos de 100 clientes ativos não é avaliado (D6-3).',
      query: "SELECT ac.city || ' · ' || ac.neighborhood, count(*) FROM authentication_contracts ac GROUP BY 1;",
    },
    clientAge: {
      key: 'clientAge', label: 'Idade do Cliente', dynamic: false, mode: 'manual',
      description: 'Pontuação por faixa etária do cliente.',
      indices: PERSON_AGE_RANGES.map((r) => ({ key: r.key, label: r.label, points: 0 })),
      query: 'SELECT p.birth_date FROM people p WHERE p.id = :clientId;',
    },
    sellerAge: {
      key: 'sellerAge', label: 'Idade do Vendedor', dynamic: false, mode: 'manual',
      description: 'Pontuação por faixa etária do vendedor.',
      indices: PERSON_AGE_RANGES.map((r) => ({ key: r.key, label: r.label, points: 0 })),
      query: 'SELECT p2.birth_date FROM people p2 WHERE p2.id = :sellerId;',
    },
    clientGender: {
      key: 'clientGender', label: 'Gênero do Cliente', dynamic: true, mode: 'manual', indices: [],
      description: 'Pontuação por gênero do cliente.',
      query: 'SELECT p.gender FROM people p WHERE p.id = :clientId;',
    },
    sellerGender: {
      key: 'sellerGender', label: 'Gênero do Vendedor', dynamic: true, mode: 'manual', indices: [],
      description: 'Pontuação por gênero do vendedor.',
      query: 'SELECT p2.gender FROM people p2 WHERE p2.id = :sellerId;',
    },
    contractType: {
      key: 'contractType', label: 'Tipo de Contrato (cortesia × pagante)', dynamic: false, mode: 'manual',
      description: 'Contrato não faturado (tipos Sebratel - Cortesia e Sebratel - Contrato de Adequação de Condomínio, receita zero) × pagante. Começa em 0; ajuste pela Pontuação Sugerida.',
      indices: [
        { key: 'cortesia', label: 'Cortesia (não faturado)', points: 0 },
        { key: 'pagante', label: 'Pagante', points: 0 },
      ],
      query: "SELECT ct.title FROM contracts c JOIN contract_types ct ON ct.id = c.contract_type_id; -- cortesia = tipos de NON_BILLED_CONTRACT_TYPES",
    },
    saleChannel: {
      key: 'saleChannel', label: 'Canal de Venda', dynamic: false, mode: 'manual',
      description: 'Canal pelo setor do vendedor do contrato no CRM: externo, interno, corporativo ou sem canal (vendedor sem setor). É o vendedor que está no contrato hoje. Começa em 0; ajuste pela Pontuação Sugerida.',
      indices: SALE_CHANNELS.map((c) => ({ key: c.key, label: c.label, points: 0 })),
      query: 'SELECT isc.title FROM contracts c JOIN people_crm_informations pci ON pci.person_id = c.seller_1_id JOIN industry_sectors isc ON isc.id = pci.industry_sector_id; -- Q_COMM_CHANNEL',
    },
    personType: {
      key: 'personType', label: 'Tipo de Pessoa (PF × PJ)', dynamic: false, mode: 'manual',
      description: 'Pessoa física (CPF) × jurídica (CNPJ), pelo documento do titular. Só o tipo é guardado; o número do documento não entra no Health Score. Começa em 0; ajuste pela Pontuação Sugerida.',
      indices: PERSON_TYPES.map((t) => ({ key: t.key, label: t.label, points: 0 })),
      query: "SELECT CASE WHEN length(regexp_replace(p.tx_id, '\\D', '', 'g')) > 11 THEN 'pj' ELSE 'pf' END FROM people p WHERE p.id = :clientId;",
    },
    sellerTenure: {
      key: 'sellerTenure', label: 'Tempo de Casa do Vendedor', dynamic: false, mode: 'manual',
      description: 'Pontuação por tempo de casa do vendedor (desde a criação do usuário).',
      indices: SELLER_TENURE_RANGES.map((r) => ({ key: r.key, label: r.label, points: 0 })),
      query: 'SELECT p2.created FROM people p2 WHERE p2.id = :sellerId;',
    },
  },
}

export function cloneDefaultCommercialConfig(): CommercialEngineConfig {
  return {
    indicators: Object.fromEntries(
      Object.entries(DEFAULT_COMMERCIAL_CONFIG.indicators).map(([k, v]) => [
        k, { ...v, indices: v.indices.map((i) => ({ ...i })) },
      ]),
    ) as Record<CommercialIndicatorKey, CommercialIndicatorConfig>,
  }
}
