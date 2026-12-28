// ─────────────────────────────────────────────────────────────────────────
// Registro central das queries de PRODUÇÃO do ETL (fetch-clients.mjs).
// Fonte ÚNICA de verdade: tanto o ETL quanto o backend (server/index.mjs)
// importam daqui. Os SQL aqui são os DEFAULTS; edições do usuário ficam em
// overrides (scripts/queries/overrides.mjs) e têm precedência em tempo de ETL.
//
// IMPORTANTE — paridade: os textos abaixo reproduzem EXATAMENTE os antigos
// `const Q_*` de fetch-clients.mjs (mesmos fragmentos, mesma composição), de
// modo que, sem nenhum override, o ETL roda idêntico ao comportamento original.
// Validado por scripts/queries/check-parity.mjs.
//
// Único token dinâmico: {{sampleClause}} (só na Q_SAMPLE) — resolvido em
// renderTemplate() conforme a execução seja amostra ou base completa. Os
// parâmetros posicionais ($1, $2) continuam literais (o ETL os passa).
// ─────────────────────────────────────────────────────────────────────────

// Data de corte do período analisado. Alterar aqui propaga para todas as
// queries que usam o filtro (default). Edições por query via override.
export const FROM_DATE = '2026-01-01'

// ─── RG-01 — janela móvel de leitura (PMO, 26/12/2026) ───────────────────
// Todos os módulos com histórico (Financeiro, Manutenção, Instalação,
// Relacionamento, Suporte) leem os 12 MESES FECHADOS mais o mês em andamento,
// até o DIA da referência, inclusive (leitura on-line, o mês corrente entra).
// O mês mais antigo só sai quando o mês corrente fecha (decidido em
// 26/12/2026, revendo a regra da manhã, que tirava o mês antigo
// logo na virada e deixava a janela com 11 meses e poucos dias).
// Ex.: referência 15/01/2027 → 01/01/2026 a 15/01/2027; referência
// 31/01/2027 (carga de 01/02/2027) → 01/02/2026 a 31/01/2027.
// Piso nos ativos: a janela não começa antes de WINDOW_FLOOR (início dos dados
// validados dos módulos). Só faz diferença nas cargas de dezembro/2026; a
// partir da carga de 01/01/2027 a janela já começa em 01/01/2026 ou depois.
// Referência: ativos = DIA ANTERIOR à carga (RG-08: a carga roda à meia-noite
// com os dados do dia anterior; assim a carga de 01/01/2027 lê exatamente
// 01/01/2026 a 31/12/2026); coorte (cancelados e
// retroativa) = data do cancelamento, limitada ao corte $3 (quem não cancelou
// até o corte usa o corte). Conexão (estado atual / 90 dias) e Comercial
// (atributos do contrato) não usam esta janela.
// FROM_DATE fica só para o que não é nota (retiradas, coorte mensal, quedas de
// PPPoE, entrada no módulo Financeiro).
export const WINDOW_FLOOR = FROM_DATE
export const winStart = (ref) => `(date_trunc('month', ${ref}::date + 1) - interval '12 months')`
export const winEnd = (ref) => `(${ref}::date + 1)`
export const ACTIVE_REF = '(current_date - 1)'
export const ACTIVE_WIN_START = `greatest(${winStart(ACTIVE_REF)}, date '${WINDOW_FLOOR}')`
export const activeWindow = (col) => `${col} >= ${ACTIVE_WIN_START} and ${col} < ${winEnd(ACTIVE_REF)}`
export const COH_REF = 'least(coalesce(c.cancellation_date::date, $3::date), $3::date)'
// `$2::date is not null`: o $2 (from) continua sendo passado pela coorte e o
// Postgres exige que todo parâmetro apareça na consulta.
export const cohWindow = (col, ref = COH_REF) =>
  `${col} >= ${winStart(ref)} and ${col} < ${winEnd(ref)} and $2::date is not null`

// ─── Contratos que NÃO são faturados ───────────────────────────
// O preço mora no PRODUTO (`service_products.selling_price`), não no contrato.
// Então um contrato de cortesia recebe o plano normal, com o preço de tabela do
// plano — e passa a contar como receita em toda a plataforma, inclusive como
// "receita em risco". Medido no banco: 205 contratos de cortesia ativos, com
// apenas 2 faturas emitidas em 24 meses.
//
// Estes tipos entram na base como CLIENTE (têm score de saúde, aparecem nos
// rankings), mas com receita ZERO. São 203 contratos e R$ 54 mil, 0,55% do MRR.
//
// Deliberadamente FORA da lista: "Sebratel - Fat. Especial" — 15 dos 41 têm
// fatura, ou seja, ali há faturamento por outro caminho e zerar seria errado.
export const NON_BILLED_CONTRACT_TYPES = [
  'Sebratel - Cortesia',
  'Sebratel - Contrato de Adequação de Condomínio',
]
const NON_BILLED_SQL = `array[${NON_BILLED_CONTRACT_TYPES.map((t) => `'${t.replace(/'/g, "''")}'`).join(', ')}]`

// ─── Telefonia, Sebratel Empresas e rádio (23/12/2026) ────────────────────
// Telefonia = Contrato Telefonia (tipo 19). Sebratel Empresas = insígnia do
// cliente. Os mesmos valores estão em src/utils/segmentation.ts (teste garante).
export const PHONE_CONTRACT_TYPE_ID = 19
export const CORP_INSIGNIAS = [1, 4, 5, 6]
// Rádio: só nas cidades da operação vendida e SÓ pelo equipamento (há cliente de
// fibra nelas). Antena = nome começa com ANTENA, ou AIR GRID, AIRGRID, NANO
// LOCO, POWERBEAM (não usar '%ANTENA%', que pega ONU "4 ANTENAS"). É rádio
// quando a antena está numa alocação mais recente que o último equipamento de
// fibra — ONU ou conversor de mídia (enlace corporativo sem ONU) — ou quando não
// há nenhum. Demais cidades: a avaliar.
export const RADIO_CITIES = ['triunfo', 'nova santa rita', 'brochier', 'maratá']
const RADIO_CITIES_SQL = `(${RADIO_CITIES.map((c) => `'${c}'`).join(', ')})`
const RADIO_BY_EQUIPMENT = `max(a.id) filter (where pat.title ilike 'ANTENA%'
                              or pat.title ilike any (array['%AIR GRID%', '%AIRGRID%', '%NANO%LOCO%', '%POWERBEAM%']))
         > coalesce(max(a.id) filter (where pat.title ilike any (array['%ONU%', '%CONVERSOR%M_DIA%'])), 0)`
// Conjunto dos contratos de rádio, calculado UMA vez por consulta (array() sem
// referência à linha de fora). Como subconsulta por linha, a carga estourava o
// limite de 120 s por consulta.
const RADIO_CONTRACT_IDS = `
  select cst.contract_id
  from (select x.contract_id from authentication_contracts x
        where lower(btrim(x.city)) in ${RADIO_CITIES_SQL}
        union
        select k.id from contracts k
        join people pp on pp.id = k.client_id
        left join people_addresses pa on pa.id = k.people_address_id
        where lower(btrim(coalesce(pa.city, pp.city))) in ${RADIO_CITIES_SQL}) alvo
  join contract_service_tags cst      on cst.contract_id = alvo.contract_id
  join assignment_incidents ai        on ai.contract_service_tag_id = cst.id
  join assignments a                  on a.id = ai.assignment_id
  join patrimony_packing_lists ppl    on ppl.assignment_id = a.id
  join patrimony_packing_list_items plis on plis.patrimony_packing_list_id = ppl.id
  join patrimonies pat                on pat.id = plis.patrimony_id
  group by cst.contract_id
  having ${RADIO_BY_EQUIPMENT}`

// ─── Base (clientes/contratos ativos) ──────────────────────────
// Duas origens: as conexões (login de internet) e, desde 23/12/2026, os
// contratos aprovados SEM conexão que são de telefonia ou da Sebratel Empresas
// (um por contrato, o serviço de maior preço; endereço do contrato).
const BASE_SOURCE = `(
  select x.contract_id, x.service_tag_id, x.service_product_id, x.city, x.neighborhood,
         x.street, x.street_number, x.state, x.lat, x.lng
  from authentication_contracts x
  union all
  (select distinct on (k.id) k.id, t.id, t.service_product_id,
          coalesce(pa.city, pp.city), coalesce(pa.neighborhood, pp.neighborhood),
          null, null, null, null, null
   from contracts k
   join people pp on pp.id = k.client_id
   left join people_addresses pa on pa.id = k.people_address_id
   left join contract_service_tags t on t.contract_id = k.id
   left join service_products s on s.id = t.service_product_id
   where k.v_status <> 'Cancelado' and k.v_stage = 'Aprovado'
     and (k.contract_type_id = ${PHONE_CONTRACT_TYPE_ID} or pp.insignia_id in (${CORP_INSIGNIAS.join(', ')}))
     and not exists (select 1 from authentication_contracts y where y.contract_id = k.id)
   order by k.id, s.selling_price desc nulls last)
)`
const BASE_FROM = `
from ${BASE_SOURCE} ac
left join contracts c on c.id = ac.contract_id
left join contract_service_tags cst on cst.id = ac.service_tag_id
left join service_products sp on sp.id = ac.service_product_id
left join contract_service_tags_catalog_services cst2 on cst2.contract_service_tag_id = cst.id
left join catalog_services cs on cs.id = cst2.catalog_service_id
-- "Forma de pagamento" migrou de payment_forms para contract_types (c.contract_type_id).
-- Alias pf mantido para nao mexer no resto (Q_SAMPLE usa pf.title payment_form).
left join contract_types pf on pf.id = c.contract_type_id
left join people p on p.id = c.client_id
left join people p2 on p2.id = c.seller_1_id
where cst2.deleted is not true
  and not (lower(btrim(coalesce(ac.city, ''))) in ${RADIO_CITIES_SQL}
    and coalesce(c.id = any (array(${RADIO_CONTRACT_IDS})), false))
`

// ─── Connection Engine — equipamentos alocados ────────────────
const EQUIP_FROM = `
from patrimony_packing_list_items plis
left join patrimony_packing_lists ppl on ppl.id = plis.patrimony_packing_list_id
left join assignments a on a.id = ppl.assignment_id
left join assignment_incidents ai on ai.assignment_id = a.id
left join contract_service_tags cst on cst.id = ai.contract_service_tag_id
left join contracts c on c.id = cst.contract_id
left join patrimonies p on p.id = plis.patrimony_id
where c.v_status <> 'Cancelado' and p.title is not null
`

// ─── Field Engine — protocolos de manutenção ──────────────────
export const FIELD_FROM = `
from assignment_incidents ai
left join assignments a on a.id = ai.assignment_id
left join incident_types it on it.id = ai.incident_type_id
left join contract_service_tags cst on cst.id = ai.contract_service_tag_id
left join contracts c on c.id = cst.contract_id
left join catalog_services cs on cs.id = ai.catalog_service_id
`
const FIELD_CAT_JOIN = `
left join solicitation_category_matrices scm on scm.id = ai.solicitation_category_matrix_id
left join solicitation_service_categories ssc1 on ssc1.id = scm.service_category_id_1
left join solicitation_service_categories ssc2 on ssc2.id = scm.service_category_id_2
left join solicitation_service_categories ssc3 on ssc3.id = scm.service_category_id_3
left join solicitation_service_categories ssc4 on ssc4.id = scm.service_category_id_4
`
const FIELD_SCHED_JOIN = `
left join service_desk_slots sds on sds.pre_reserved_assignment_id = a.id
left join people p2 on p2.id = sds.resource_id
`

// ─── Agendamentos = visitas (item M6, parte 1 — decidido em 03/11/2026) ───
// A agenda (service_desk_slots) é dividida em horários de 30 minutos. Uma visita
// de 1 hora ocupa 2 horários seguidos, e o count(distinct sds.id) antigo contava
// 2 "agendamentos". Exemplo conferido: contrato com 4 protocolos, 1 visita cada,
// 2 horários seguidos cada → a tela mostrava 8.
// Regra: no mesmo protocolo, horários encostados (um começa quando o anterior
// termina) ou sobrepostos (dois técnicos no mesmo horário) formam 1 visita; um
// intervalo entre eles abre outra. Vale para Manutenção e Instalação.
// `body` = trecho "from … where …" que já traz c, a, sds e p2.
const schedVisitsSql = (body) => `
select contract_number,
  count(*) filter (where begin_date is not null and (prev_end is null or prev_end < begin_date)) schedule_count,
  array_remove(array_agg(distinct tech), null) technicians
from (
  select contract_number, tech, begin_date,
    max(end_date) over (partition by aid order by begin_date, end_date, tech
      rows between unbounded preceding and 1 preceding) prev_end
  from (
    select distinct c.contract_number, a.id aid, sds.begin_date, sds.end_date, p2.name tech
    ${body}
  ) s
) v
group by contract_number
`

// ─── Escopo da Manutenção (expurgo, item M1 do plano de ajustes) ──────────
// Antes entrava todo protocolo de tipo ativo — instalação, financeiro, registro
// de atendimento, cancelamento… — inclusive os resolvidos pelo suporte remoto. Medido
// em 03/11/2026 (contratos ativos, protocolos desde 01/01/2026): só 11% dos
// protocolos contados eram reparo feito por equipe de campo. A regra abaixo foi validada linha a linha pela área (planilha
// "PROT MANUT HEALTH SCORE", coluna ANÁLISE) e reproduz as 593 combinações de
// tipo × serviço × equipe sem divergência.
//
//   1. Tipo de protocolo de reparo (pelo CÓDIGO, que muda menos que o nome;
//      btrim porque há código gravado com TAB no fim). Prevenção (136 e 138)
//      fica fora por decisão da área: é iniciativa da empresa, não problema do
//      cliente.
//   2. Equipe ATUAL do protocolo é de campo. Suporte - Atendimento (77% dos
//      protocolos de manutenção, quase todos sem visita) fica fora.
//   3. Serviço (catálogo) de suporte remoto ("Suporte Técnico …") não conta
//      em nenhuma equipe. Até 22/12/2026 a Equipe Field Service era exceção;
//      conferido nos últimos 6 meses, o que caía lá era requisição de
//      informação, correção de cadastro ou erro de abertura, sem reparo. Mesma
//      leitura da dashboard de Manutenção: catálogo Suporte Técnico = resolvido
//      sem ir a campo (fica para o módulo do Suporte).
//   4. Catálogo Operações Corporativas só conta quando o protocolo foi
//      agendado no campo (service_desk_slots), como o tipo corporativo na
//      Instalação (22/12/2026).
export const FIELD_MAINT_CODES = [
  'MNT.CLN.TEC.052', // TEC - Suporte técnico
  'MNT.CLN.TEC.134', // TEC-MANUT-ACESSO-CLI-INCIDENTE/PROBLEMA
  'MNT.CLN.TEC.139', // TEC-MANUT-ACESSO-CLI-REQUISICAO
  'MNT.CLN.TEC.137', // TEC-MANUT-ACESSO-CLI-INCIDENTE/RECORRENTE
  'MNT.CLN.TEC.164', // TEC-MANUT-ACESSO-CLI-INTENCAO-CANCELAMENTO
  'MNT.CLN.TEC.167', // TEC-MANUT-ACESSO-CLIENTE-CORP
  'MNT.CLN.TEC.135', // TEC-ACESSO-CLI-RETORNO-PRIORITARIO
  // 10/12/2026: reparo corporativo (Sebratel Empresas) que vai a campo. Com o
  // filtro de equipe, só conta o que cai nas equipes de campo; o atendido pelo
  // time interno (Manutenção Corporativo, COR) continua fora (PMO, P15).
  'MNT.CLN.TEC.146', // TEC-CORP-MANUT-INCIDENTE/PROBLEMA
]
// 01/12/2026: 'Técnica [Nova Santa Rita]' saiu. Ela e a 'Técnica [Triunfo]'
// atendiam o segmento de rádio, vendido (baixa em massa dos contratos em
// 30/06/2026). Dos contratos de Nova Santa Rita com protocolo em 2026 só 5
// seguem ativos (links IP corporativos) e, desde ago/2026, são atendidos por
// COR, Corporativo, Suporte - Atendimento e Field Service.
// Preventivo (PMO, 26/12/2026): protocolo de prevenção executado no campo conta
// A FAVOR, +10 por mês com preventivo (no máximo 1 por mês). Não entra na
// contagem de reparos (M2), no SLA nem nas improdutivas. Executado = agendado no
// campo (service_desk_slots) e concluído, não cancelado; o mês é o da conclusão.
// Vale para qualquer equipe: o dado registrado decide (o tipo de prevenção feito
// fora da agenda de campo, como o da equipe Suporte, não conta).
export const FIELD_PREVENT_CODES = [
  'MNT.CLN.TEC.136', // TEC-MANUT-ACESSO-CLI-PREVENCAO/PROBLEMA
  'MNT.CLN.TEC.138', // TEC-MANUT-ACESSO-CLI-PREVENCAO/RECORRENTE
  'MNT.CLN.TEC.147', // TEC-CORP-PREVENTIVO-ACESSO-CLI-PREVENCAO/PROBLEMA
]
const fieldPreventSql = (windowSql, statusSql) => `
select c.contract_number, count(distinct date_trunc('month', a.conclusion_date)) meses
from assignment_incidents ai
join assignments a on a.id = ai.assignment_id
join incident_types it on it.id = ai.incident_type_id
join contract_service_tags cst on cst.id = ai.contract_service_tag_id
join contracts c on c.id = cst.contract_id
where btrim(it.code) = any(${sqlList(FIELD_PREVENT_CODES)})
  and ai.incident_status_id is distinct from ${INCIDENT_STATUS_CANCELLED}
  and a.conclusion_date is not null
  and exists (select 1 from service_desk_slots sx where sx.pre_reserved_assignment_id = a.id)
  and ${windowSql} and ${statusSql}
  and c.contract_number::text = any($1::text[])
group by 1`
export const FIELD_TEAMS = [
  'Equipe Field Service',
  'Equipe de Reparo NHO/SLE/SPS',
  'Equipe de Reparo EIO/CAN',
  'Equipe de Tecnologia NHO/SLE/SPS',
]
const sqlList = (xs) => `array[${xs.map((x) => `'${x.replace(/'/g, "''")}'`).join(', ')}]`
export const FIELD_TEAM_JOIN = `
left join teams tm on tm.id = a.team_id
`
// Item M10 (decidido em 03/11/2026): protocolo cancelado não conta — sai da
// contagem, do SLA, da agenda, dos motivos e dos técnicos. O status fica em
// assignment_incidents.incident_status_id (assignments.status vem sempre nulo);
// 8 = cancelado, conferido contra a tela do Voalle. No escopo da Manutenção
// eram 5,5% dos protocolos.
// Vale também para a Instalação (INST_WHERE e as duas de coorte ATV), decidido
// no mesmo dia.
export const INCIDENT_STATUS_CANCELLED = 8
// Escopo SEM o corte de cancelado: usado só pelas improdutivas (proposta de
// 01/12/2026, decisão final do PMO). Protocolo cancelado continua fora da
// contagem, do SLA, da agenda, dos motivos e dos técnicos (M10), mas a visita
// improdutiva dele conta: o cliente pediu e o técnico se deslocou.
export const FIELD_SCOPE_ALL_STATUS = `
  btrim(it.code) = any(${sqlList(FIELD_MAINT_CODES)})
  and btrim(tm.title) = any(${sqlList(FIELD_TEAMS)})
  and coalesce(cs.title, '') not ilike 'Suporte T_cnico%'
  and (coalesce(cs.title, '') not ilike 'Opera__es Corporativas%'
       or exists (select 1 from service_desk_slots sx where sx.pre_reserved_assignment_id = a.id))
`
const FIELD_SCOPE = `${FIELD_SCOPE_ALL_STATUS}
  and ai.incident_status_id is distinct from ${INCIDENT_STATUS_CANCELLED}
`
// ─── Improdutivas (M6 e Instalação, decididos em 03/11/2026) ─────────────
// A agenda (service_desk_slots) guarda só a reserva atual: remarcação não deixa
// rastro lá (L3). O rastro fica no relato da visita: o técnico registra o motivo
// da improdutiva como código no texto (reports.description: MAN.*, INST.*,
// OPER.*), em uso desde jan/2026. As queries devolvem TODOS os códigos achados,
// por contrato; quem decide o peso (a favor ou contra) é a tabela em
// src/utils/improdutive.ts. Vale o significado do código, e a área é a do
// protocolo — o técnico às vezes usa o código da outra área.
// Código 2.015 ("2.015 - REL - IMPRODUTIVO - Fechamento de Instalação de
// Fibra", 01/12/2026): formulário de fechamento do app que marca a visita como
// improdutiva SEM código de motivo — o motivo vai em texto livre. Em 2026
// (jan–out; some depois de 13/10) houve visitas de instalação só com ele,
// invisíveis até aqui. Entra como código próprio, causa 'processo' e 0 ponto
// (src/utils/improdutive.ts): aparece na tela e o PMO decide o peso. Não entra
// quando a mesma visita (protocolo, dia) já tem um código MAN/INST/OPER em
// outro relato — a visita já está contada por ele.
// Código 2.016 ("INST - IMPRODUTIVO - ERRO BACKOFFICE", cadastrado no Voalle
// em 17/10/2026, incluído em 10/12/2026): formulário com motivo próprio (erro
// do backoffice, causa da empresa); vale quando o relato não traz código
// MAN/INST/OPER.
export const IMPROD_CODE_SQL = `(case
    when r.description ~ '(MAN|INST|OPER)\\.[0-9]{3}'
      then substring(r.description from '((?:MAN|INST|OPER)\\.[0-9]{3})')
    when r.description ~ '2\\.016\\s*-' then '2.016'
    when r.description ~ '2\\.015\\s*-' and not exists (
      select 1 from reports r2
      where r2.assignment_id = a.id and r2.id <> r.id
        and r2.beginning_date::date = r.beginning_date::date
        and r2.description ~ '(MAN|INST|OPER)\\.[0-9]{3}')
      then '2.015'
  end)`
// Contagem por VISITA E CÓDIGO (proposta de 01/12/2026, decidida em 10/12/2026 — P13):
// as queries agrupam por contrato e código, então cada (protocolo, dia do
// relato) conta 1 por código. Relato repetido da mesma visita não soma de
// novo; dois motivos diferentes no mesmo dia continuam valendo 2. Medido em
// 01/12/2026 (Manutenção 2026, sem cancelados): poucos contratos mudam, com
// diferença máxima de 4.
const IMPROD_COUNT_SQL = `count(distinct (a.id, r.beginning_date::date))`
// ─── Agendamento a pedido do cliente (item M7, decidido em 05/11/2026) ────
// Fonte: checklist de abertura (assignment_incidents.beginning_checklist, item
// "Pedido do Cliente"); sem checklist, a máscara do relato ("Motivo da Data:
// ( ) Conforme Agenda ( ) Pedido do Cliente"); protocolos criados a partir de
// CHECKLIST_ONLY_FROM usam só o checklist. Vale o que está registrado, mesmo
// quando o atendente marca pedido sem motivo (decisão da área).
// Desfecho de cada protocolo a pedido:
//   ok     = sem improdutiva da empresa e encerrado no dia agendado (ou antes) → 0, sem atraso
//   falha  = improdutiva da empresa ou encerrado depois do dia                → atraso normal e −
// Todo protocolo a pedido sai da Média de SLA (PMO, 26/12/2026; o desfecho
// "neutro" deixou de existir — pedido_neutro fica sempre 0).
// Este marcador do checklist é a regra da Manutenção para separar o agendamento
// a pedido do cliente do agendamento conforme a agenda (RG-05, 27/12/2026); a
// ideia é levar a mesma metodologia para a Instalação no futuro.
// Os códigos de improdutiva espelham src/utils/improdutive.ts (teste garante).
export const CHECKLIST_ONLY_FROM = '2026-11-01'
export const IMPROD_EMPRESA_CODES = ['MAN.001', 'MAN.004', 'MAN.005', 'MAN.006', 'MAN.007', 'MAN.010', 'MAN.012', 'MAN.013',
  'INST.004', 'INST.005', 'INST.007', 'INST.008', 'INST.009', 'INST.010', 'INST.011', 'INST.012',
  'INST.014', 'INST.015', 'INST.017', 'INST.018', 'INST.019', 'INST.023', 'OPER.001', 'OPER.002', '2.016']
export const IMPROD_CLIENTE_CODES = ['MAN.002', 'MAN.003', 'MAN.008', 'MAN.009', 'MAN.011',
  'INST.001', 'INST.002', 'INST.003', 'INST.006', 'INST.013', 'INST.016', 'INST.020', 'INST.021',
  'INST.022', 'INST.024', 'INST.025', 'INST.026', 'INST.027']
// `protBody` = "from … where …" dos protocolos de manutenção (com c, a, ai).
export const clientRequestSql = (protBody) => String.raw`
with prot as materialized (
  select a.id assignment_id, max(c.contract_number) contract_number, max(a.created) criado,
    (max(a.conclusion_date) > max(ai.responsible_final_date))
      or (max(a.conclusion_date) is null and max(ai.responsible_final_date) < now()) atrasado,
    case when max(a.conclusion_date) is not null
      then (extract(epoch from (max(a.conclusion_date) - max(a.created))) / 86400.0)::numeric end sla_days,
    max(a.conclusion_date) encerrado
  ${protBody}
  group by a.id
),
checklist as materialized (
  select p.assignment_id,
         max(case when lower(item->>'label') like 'pedido do cliente%' then item->>'value' end) pedido_valor
  from prot p
  cross join lateral (
    select ai.beginning_checklist ck
    from assignment_incidents ai
    where ai.assignment_id = p.assignment_id
      and ai.beginning_checklist is not null and ai.beginning_checklist <> ''
      and left(btrim(ai.beginning_checklist), 1) in ('[', '{')
  ) x
  cross join lateral (
    select case when jsonb_typeof(x.ck::jsonb) = 'array' then x.ck::jsonb
                else (select jsonb_agg(v) from jsonb_each(x.ck::jsonb) as e(k, v)) end arr
  ) n
  cross join lateral jsonb_array_elements(n.arr) as item
  group by p.assignment_id
),
mascara as materialized (
  select p.assignment_id,
         (substring(lower(norm.txt) from 'motivo da data:(.*?)conforme agenda')  ~ '\([^)]*x[^)]*\)') conforme_marc,
         (substring(lower(norm.txt) from 'conforme agenda(.*?)pedido do cliente') ~ '\([^)]*x[^)]*\)') pedido_marc
  from prot p
  cross join lateral (
    select r.description
    from reports r
    where r.assignment_id = p.assignment_id and r.description ilike '%Motivo da Data:%'
    order by r.beginning_date
    limit 1
  ) m
  cross join lateral (
    select replace(regexp_replace(regexp_replace(regexp_replace(
             translate(m.description, chr(160) || chr(8199) || chr(8239), '   '),
           '(?i)<br\s*/?>', E'\n', 'g'), '(?i)</p\s*>', E'\n', 'g'),
         '<[^>]+>', '', 'g'), '*', '') txt
  ) norm
  where p.criado < '${CHECKLIST_ONLY_FROM}'
),
pedido as materialized (
  select p.assignment_id, p.encerrado
  from prot p
  left join checklist c on c.assignment_id = p.assignment_id
  left join mascara m on m.assignment_id = p.assignment_id
  where case when lower(c.pedido_valor) in ('1','sim','s','true','t') then true
             when lower(c.pedido_valor) in ('0','não','nao','n','false','f') then false
             when p.criado >= '${CHECKLIST_ONLY_FROM}' then false
             else coalesce(m.pedido_marc and not m.conforme_marc, false) end
),
slot as materialized (
  select p.assignment_id, s.inicio_agendado
  from pedido p
  cross join lateral (
    select min(sds.begin_date) inicio_agendado
    from service_desk_slots sds
    where sds.pre_reserved_assignment_id = p.assignment_id
  ) s
),
improd as materialized (
  select p.assignment_id, i.imp_empresa, i.imp_cliente
  from pedido p
  cross join lateral (
    select
      bool_or(substring(r.description from '((?:MAN|INST|OPER)\.[0-9]{3})') = any(${sqlList(IMPROD_EMPRESA_CODES)})) imp_empresa,
      bool_or(substring(r.description from '((?:MAN|INST|OPER)\.[0-9]{3})') = any(${sqlList(IMPROD_CLIENTE_CODES)})) imp_cliente
    from reports r
    where r.assignment_id = p.assignment_id
  ) i
),
resultado as (
  select p.contract_number, p.atrasado, p.sla_days, pd.assignment_id is not null a_pedido,
    case when pd.assignment_id is null then null
         when coalesce(i.imp_empresa, false) then 'falha'
         when p.encerrado is null or s.inicio_agendado is null then null
         when p.encerrado::date <= s.inicio_agendado::date then 'ok'
         else 'falha' end desfecho
  from prot p
  left join pedido pd on pd.assignment_id = p.assignment_id
  left join slot s on s.assignment_id = p.assignment_id
  left join improd i on i.assignment_id = p.assignment_id
)
select contract_number,
  count(*) filter (where desfecho = 'ok') pedido_ok,
  count(*) filter (where desfecho = 'falha') pedido_falha,
  count(*) filter (where desfecho = 'neutro') pedido_neutro,
  count(*) filter (where desfecho in ('ok', 'neutro') and atrasado) atrasos_perdoados,
  round(avg(sla_days) filter (where not a_pedido and sla_days is not null), 2) avg_sla_restante
from resultado
group by contract_number
having count(*) filter (where desfecho is not null) > 0
`
const FIELD_WHERE = `
where ${FIELD_SCOPE}
  and ${activeWindow('a.created')}
  and c.v_status <> 'Cancelado'
`
// Improdutivas da Manutenção: mesmo escopo, com protocolo cancelado.
const FIELD_WHERE_IMPROD = `
where ${FIELD_SCOPE_ALL_STATUS}
  and ${activeWindow('a.created')}
  and c.v_status <> 'Cancelado'
`

// ─── Installation Engine — protocolos de instalação (ATV) ─────
// Escopo da Instalação (10/12/2026, revisto em 23/12/2026): conta o que vai a
// campo e a telefonia.
//  - Telefonia passa a contar (23/12/2026): o segmento entrou no Health Score.
//  - Tipo corporativo (CORP no código ou no título; ATV.EMP = Sebratel
//    Empresas) conta quando o protocolo foi agendado no campo OU teve patrimônio
//    alocado (P22, 27/12/2026): os tipos corporativos não são
//    agendados pelo Field Service, então a agenda sozinha deixava de fora
//    instalações com equipamento (2026: 200 de 335 corporativos sem agenda,
//    117 deles "Instalação de Fibra – CORPORATIVO"). Ativação sem agenda e sem
//    patrimônio (remota) segue fora. A empresa (Sebratel × Sebratel Empresas)
//    vem da insígnia do cliente (filtro de Empresa), não do tipo do protocolo.
//  - TEC-CORP-CANCELAMENTO-RETIRADA DE EQUIPAMENTOS (ATV.CLN.TEC.181) tem
//    prefixo ATV mas não é instalação: fica fora.
//  - Os demais ATV contam como antes, agendados ou não: o protocolo residencial
//    em aberto, ainda sem agenda, é justamente o que pode estar atrasando.
// A equipe não serve de critério: é a que está com o protocolo hoje (depois da
// instalação, quase todos ficam com o Financeiro).
export const INST_PHONE_CODES = [
  'ATV.CLN.TEC.011', // TEC - Instalação Telefonia
  'ATV.CLN.TEC.013', // TEC - Instalação Telefonia com Portabilidade - Telefonia
  'ATV.CLN.TEC.024', // TEC - Telefonia - Reativação
]
export const INST_EXCLUDED_CODES = [
  'ATV.CLN.TEC.181', // TEC-CORP-CANCELAMENTO-RETIRADA DE EQUIPAMENTOS
]
export const INST_TYPE_SCOPE = `it.code like 'ATV%'
  and btrim(it.code) <> all(${sqlList(INST_EXCLUDED_CODES)})
  and (btrim(it.code) = any(${sqlList(INST_PHONE_CODES)})
       or not (it.code ilike '%CORP%' or it.title ilike '%CORP%' or it.code like 'ATV.EMP%')
       or exists (select 1 from service_desk_slots sx where sx.pre_reserved_assignment_id = a.id)
       or exists (select 1 from patrimony_packing_lists ppx
                   join patrimony_packing_list_items plx on plx.patrimony_packing_list_id = ppx.id
                  where ppx.assignment_id = a.id))`
const INST_WHERE = `
where it.active is true and ${INST_TYPE_SCOPE}
  and ai.incident_status_id is distinct from ${INCIDENT_STATUS_CANCELLED}
  and ${activeWindow('a.created')}
  and c.v_status <> 'Cancelado'
`
// Chuva na Instalação (PMO, 27/12/2026): "se chover, pontuar apenas pelo tempo
// de instalação". O protocolo com improdutiva por chuva (INST.004/005,
// MAN.004/005 no relato) não conta como SLA atrasado; a improdutiva por chuva
// vale 0 (src/features/installation-engine/installationConfig.ts). O atraso
// continua aparecendo no trecho Agendamento → Instalação da jornada.
export const INST_RAIN_CODES = ['INST.004', 'INST.005', 'MAN.004', 'MAN.005']
const INST_RAIN_SQL = `exists (select 1 from reports rc
      where rc.assignment_id = a.id and rc.description ~ '(INST|MAN)\\.00[45]')`
// Improdutivas da Instalação: mesmo escopo, com protocolo cancelado.
const INST_WHERE_IMPROD = `
where it.active is true and ${INST_TYPE_SCOPE}
  and ${activeWindow('a.created')}
  and c.v_status <> 'Cancelado'
`

// ─── Reagendamentos sem improdutiva (PMO, 26/12/2026 — Manutenção e Instalação)
// A agenda (service_desk_slots) guarda só a reserva atual. A remarcação fica
// no relato que o sistema grava a cada mudança: "Reagendado para DD/MM/AAAA no
// turno da …". Conta 1 por (minuto, data e turno novos): o mesmo reagendamento
// gravado duas vezes no mesmo minuto vale um. Improdutivas = visitas com
// código de motivo (MAN/INST/OPER), 1 por dia e código. O protocolo com mais
// reagendamentos do que improdutivas conta −1 (por protocolo, somado no
// contrato). Inclui a remarcação antes da visita (decisão de 26/12/2026: todos).
const REAG_LATERAL = `
cross join lateral (
  select
    count(distinct (date_trunc('minute', r.beginning_date),
                    substring(r.description from 'Reagendado para ([0-9]{2}/[0-9]{2}/[0-9]{4} no turno da [[:alpha:]]+)')))
      filter (where r.description ~ '^\\s*Reagendado para [0-9]{2}/[0-9]{2}/[0-9]{4}') reag,
    count(distinct (r.beginning_date::date, substring(r.description from '((?:MAN|INST|OPER)\\.[0-9]{3})')))
      filter (where r.description ~ '(MAN|INST|OPER)\\.[0-9]{3}') improd
  from reports r
  where r.assignment_id = a.id
) rr
`
const reagSql = (fromWhere) => `
select c.contract_number,
  count(distinct a.id) filter (where rr.reag > rr.improd) protocolos,
  sum(rr.reag) reagendamentos
${fromWhere}
group by 1
having count(distinct a.id) filter (where rr.reag > rr.improd) > 0
`

// ─── Jornada da instalação (itens M8 e M12, decididos em 06/11/2026) ──────
// M12: o fim da instalação é a 1ª ALOCAÇÃO do patrimônio no protocolo
// (patrimony_packing_list_items.created): registrada logo depois da visita e
// antes da entrada no Financeiro, que deixa de contar. Sem alocação (ex.:
// telefonia), vale o encerramento, como antes.
const INST_ALLOC_SQL = (assignmentRef, upTo = '') => `(select min(plis.created)
      from patrimony_packing_lists ppl
      join patrimony_packing_list_items plis on plis.patrimony_packing_list_id = ppl.id
      where ppl.assignment_id = ${assignmentRef}${upTo})`
// Ação de agendar do BKO = 1º relato de agendamento (mesma regra do projeto SLA
// BKO), não o horário reservado na agenda.
const BKO_SCHEDULE_REPORT = `(r.description ilike '%agendad%' or r.description ilike '%agendamento%')
        and (r.description ilike '%turno%' or r.description ilike '%agendad%para%' or r.description ilike '%agendamento%para%')`
// M8: por contrato vale SÓ a 1ª instalação (1º protocolo ATV não cancelado,
// pela abertura, de qualquer data e tipo ATV, ativo ou não): as seguintes são
// ajuste, duplicidade, teste ou troca de endereço (conferido em 06/11/2026). A
// 1ª entra se foi aberta na janela. As horas (úteis no BKO, corridas na
// instalação) e o A1 do uMov são calculados no ETL (scripts/sla/journey.mjs).
// Datas saem como texto local: o motor de horas úteis trabalha em horário de
// parede. O CPF (só dígitos) é a chave do cruzamento com o uMov e não vai para
// o snapshot.
const installJourneySql = ({ scope, window, upTo = '' }) => `
with prim as materialized (
  select distinct on (c.id)
    c.contract_number, a.id assignment_id, ai.protocol, a.created aberto,
    c.created contrato_criado, c.seller_1_id, ai.client_id, c.cancellation_date cancelamento
  from assignment_incidents ai
  join assignments a on a.id = ai.assignment_id
  join incident_types it on it.id = ai.incident_type_id
  join contract_service_tags cst on cst.id = ai.contract_service_tag_id
  join contracts c on c.id = cst.contract_id
  where ${INST_TYPE_SCOPE}
    and ai.incident_status_id is distinct from ${INCIDENT_STATUS_CANCELLED}
    and ${scope}
  order by c.id, a.created, a.id
)
select p.contract_number, p.protocol protocolo,
  (select isc.title from people_crm_informations pci
     join industry_sectors isc on isc.id = pci.industry_sector_id
    where pci.person_id = p.seller_1_id limit 1) canal,
  regexp_replace(coalesce(pe.tx_id, ''), '\\D', '', 'g') cpf,
  to_char(p.contrato_criado, 'YYYY-MM-DD HH24:MI:SS') contrato_criado,
  to_char(p.aberto, 'YYYY-MM-DD HH24:MI:SS') aberto,
  to_char((select min(r.beginning_date) from reports r
            where r.assignment_id = p.assignment_id
              and ${BKO_SCHEDULE_REPORT}${upTo.replace('{{col}}', 'r.beginning_date')}), 'YYYY-MM-DD HH24:MI:SS') agendamento,
  to_char(${INST_ALLOC_SQL('p.assignment_id', upTo.replace('{{col}}', 'plis.created'))}, 'YYYY-MM-DD HH24:MI:SS') primeira_alocacao,
  -- Antecipado (PMO, 27/12/2026): 1º agendamento = a 1ª reserva da agenda
  -- (menor reserved_date; a agenda guarda as reservas antigas na remarcação),
  -- como "data|turno" (shift 1 = manhã, 2 = tarde).
  (select to_char(sx.slot_date, 'YYYY-MM-DD') || '|' || sx.shift
     from service_desk_slots sx
    where sx.pre_reserved_assignment_id = p.assignment_id
      and sx.reserved_date is not null and sx.deleted is not true${upTo.replace('{{col}}', 'sx.reserved_date')}
    order by sx.reserved_date, sx.begin_date limit 1) agenda_1a
from prim p
left join people pe on pe.id = p.client_id
where ${window}
`

// ─── Relationship Engine — protocolos de relacionamento ───────
const REL_FROM = `
from assignment_incidents ai
left join assignments a on a.id = ai.assignment_id
left join incident_types it on it.id = ai.incident_type_id
left join people p2 on p2.id = a.responsible_id
left join contract_service_tags cst on cst.id = ai.contract_service_tag_id
left join contracts c on c.id = cst.contract_id
`
const CANCEL_IDS = '(1142,1131,1021,1143,1154)'
// Separação Suporte × Relacionamento pelo código (PMO, 25/12/2026): o Suporte
// conta só os técnicos (código MNT ou MDP) com equipe Suporte ou COR, sem agenda
// de campo. O MNT já fica fora daqui; o MDP que o Suporte conta sai do
// Relacionamento. Todo o resto fora de ATV e MNT fica aqui, de qualquer equipe,
// inclusive o atendimento feito pela equipe Suporte e o autoatendimento da Isa.
const REL_NOT_SUP = `
  and not (
    coalesce(btrim(it.code), '') like 'MDP%'
    and coalesce((select btrim(t.title) from teams t where t.id = a.team_id), '') ~* '^(COR\\y|Suporte)'
    and ai.incident_status_id is distinct from 8
    and not exists (select 1 from service_desk_slots s where s.pre_reserved_assignment_id = a.id)
  )
`
const REL_WHERE = `
where it.active is true
  and not (it.code like 'ATV%' or it.code like 'MNT%')
  and ${activeWindow('a.created')} and c.v_status <> 'Cancelado'
  ${REL_NOT_SUP}
`

// ─── Suporte Engine — acionamentos remotos (Suporte + COR) ─────
// Regra (25/12/2026): acionamento técnico do cliente resolvido sem ida a campo,
// com equipe atual Suporte ou COR: só tipos de código MNT ou MDP (falha,
// configuração, senha, informação, ISA e os ainda em aberto). O atendimento com
// outro código (financeiro, cadastro, ouvidoria) conta no Relacionamento, mesmo
// quando é a equipe Suporte que atende. Ficam de fora protocolo cancelado
// (status 8) e contrato cancelado. Telefonia (MNT.CLN.TEC.008) remota entra de qualquer
// equipe e conta como COR quando não está com o Suporte. ISA inclui o usuário
// de integração UMOV ME TECNOLOGIA. A janela é a da RG-01 (12 meses fechados + o mês corrente) e a nota usa a média por
// mês. "falha" (MNT.CLN.TEC.001 ou instabilidade, indisponibilidade, lentidão,
// exceto prevenção) é só informação na tela.
// Corporativo (PMO, P15, 26/12/2026): o reparo de cliente corporativo feito pelo
// time interno, sem ida a campo, conta aqui. Pelo CÓDIGO, de qualquer equipe
// que não seja de campo (Manutenção Corporativo, Manutenções FO, Instalação
// Corporativo…): o que cai numa equipe de campo já é da Manutenção. Auditoria e
// correção técnica internas (MNT.EMP.TEC.023/015) não são pedido do cliente e
// ficam fora.
export const SUP_CORP_CODES = [
  'MNT.CLN.TEC.119', // Manutenção de Cliente Corporativo/PME
  'MNT.CLN.TEC.145', // TEC-CORP-MANUT-ACESSO-CLI-REQUISICAO
  'MNT.CLN.TEC.146', // TEC-CORP-MANUT-INCIDENTE/PROBLEMA
  'MNT.CLN.TEC.167', // TEC-MANUT-ACESSO-CLIENTE-CORP
]
const SUP_SQL = (since, until, contractFilter) => `
select contract_number,
  count(*) total,
  count(*) filter (where is_cor) total_cor,
  count(*) filter (where is_isa) total_isa,
  count(*) filter (where aberto) abertos,
  count(*) filter (where falha) falhas,
  to_json((array_agg(json_build_object(
      'numero', protocolo, 'data', to_char(criado, 'YYYY-MM-DD'), 'equipe', case when is_cor then 'cor' else 'suporte' end,
      'tipo', tipo, 'motivo', motivo, 'isa', is_isa, 'aberto', aberto, 'falha', falha)
    order by criado desc))[1:30]) protocolos
from (
  select c.contract_number, a.id, max(ai.protocol::text) protocolo, max(a.created) criado,
    max(it.title) tipo,
    max(concat_ws(' > ', ssc1.title, ssc2.title, ssc3.title, ssc4.title)) motivo,
    bool_or(btrim(tm.title) ~* '^COR\\y'
      or (coalesce(btrim(it.code), '') = 'MNT.CLN.TEC.008' and btrim(tm.title) !~* '^Suporte')) is_cor,
    coalesce(bool_or(u.name ilike 'ISA - AGENTE VIRTUAL%' or btrim(u.name) ilike 'UMOV ME TECNOLOGIA'), false) is_isa,
    bool_and(a.conclusion_date is null) aberto,
    bool_or(
      coalesce(it.title, '') !~* 'PREVEN[CÇ]'
      and (coalesce(btrim(it.code), '') = 'MNT.CLN.TEC.001'
        or concat_ws(' ', ssc1.title, ssc2.title, ssc3.title, ssc4.title)
           ~* '(instabilidade|indisponibilidade|instável|indisponível|lentidão)')
    ) falha
  from assignment_incidents ai
  join assignments a on a.id = ai.assignment_id
  join teams tm on tm.id = a.team_id
  join contract_service_tags cst on cst.id = ai.contract_service_tag_id
  join contracts c on c.id = cst.contract_id
  left join v_users u on u.id = a.created_by
  left join incident_types it on it.id = ai.incident_type_id
  left join solicitation_category_matrices scm on scm.id = ai.solicitation_category_matrix_id
  left join solicitation_service_categories ssc1 on ssc1.id = scm.service_category_id_1
  left join solicitation_service_categories ssc2 on ssc2.id = scm.service_category_id_2
  left join solicitation_service_categories ssc3 on ssc3.id = scm.service_category_id_3
  left join solicitation_service_categories ssc4 on ssc4.id = scm.service_category_id_4
  where (btrim(tm.title) ~* '^(COR\\y|Suporte)' or coalesce(btrim(it.code), '') = 'MNT.CLN.TEC.008'
         or (btrim(it.code) = any(${sqlList(SUP_CORP_CODES)}) and btrim(tm.title) <> all(${sqlList(FIELD_TEAMS)})))
    and a.created >= ${since}${until}
    and ai.incident_status_id is distinct from 8
    and coalesce(btrim(it.code), '') ~ '^(MNT|MDP)'
    and not exists (select 1 from service_desk_slots s where s.pre_reserved_assignment_id = a.id)
    and ${contractFilter}
    and c.contract_number::text = any($1::text[])
  group by c.contract_number, a.id
) q
group by contract_number
`

// ─── Financeiro — status de cada fatura ────────────────────────
//   on_time = paga até o vencimento | late = paga após o vencimento
//   overdue = sem pagamento e já vencida | open = sem pagamento e a vencer
const INV_STATUS = `
  case
    when frt2.client_paid_date is null and frt.expiration_date < now() then 'overdue'
    when frt2.client_paid_date is null then 'open'
    when frt2.client_paid_date > frt.expiration_date then 'late'
    else 'on_time'
  end
`
const INV_BASE = (extraWhere) => `
  from contracts c
  join financial_receivable_titles frt on frt.contract_id = c.id
  left join financial_receipt_titles frt2 on frt2.financial_receivable_title_id = frt.id
  left join financers_natures fn on fn.id = frt2.financer_nature_id
  where c.v_status <> 'Cancelado'
    and frt.title like '%FAT%'
    and frt.deleted = 'False'
    and frt.renegotiated = 'False'
    and frt.bill_title_id is null
    and (fn.title is null or fn.title <> 'DF - TARIFA BAIXA DE TÍTULO')
    and date(frt.issue_date) >= '${FROM_DATE}'
    ${extraWhere}
`

// ─── Financeiro — janela móvel (FIN-01, revisão da PMO de 26/12/2026) ──────
// A janela da RG-01: os 12 meses fechados mais o mês em andamento, até o DIA
// da referência, inclusive. Ex.: referência 15/01/2027 → 01/01/2026 a
// 15/01/2027. O mês corrente entra (leitura on-line), como na Rede.
// Referência: na carga dos ativos, a data da carga; na coorte, a data do
// cancelamento (limitada ao corte da coorte, $3). A fatura entra pelo
// VENCIMENTO (só as já vencidas até a referência); o desbloqueio pela data do
// evento; a renegociação pela data do acordo. As faixas saem de
// scripts/fin/financialJoin.mjs.
export const FIN_REF_ACTIVE = ACTIVE_REF
export const FIN_REF_COHORT = COH_REF
const finWindow = (col, ref) => `${col} >= ${ref === ACTIVE_REF ? ACTIVE_WIN_START : winStart(ref)}
    and ${col} < ${winEnd(ref)}`

// Desbloqueio por confiança (evento do contrato). O bloqueio automático traz o
// número da fatura no texto; o desbloqueio, não.
export const TRUST_UNLOCK_DESCRIPTIONS = [
  'Desbloqueio Financeiro realizado pelo cliente através do atendimento telefônico.',
  'Desbloqueio Financeiro realizado pela tela de atendimento ao cliente.',
  'Desbloqueio Financeiro realizado pelo usuário através do Portal de Relacionamento.',
]
const TRUST_UNLOCK_SQL = `(${TRUST_UNLOCK_DESCRIPTIONS.map((d) => `'${d}'`).join(',\n    ')})`

// Pior atraso por contrato: fatura paga conta até o pagamento; fatura ainda em
// aberto (ou paga depois da referência) conta até a data de referência.
export const finInvSql = (ref, statusWhere) => `
with fat as (
  select c.contract_number, frt.id, frt.expiration_date::date venc,
         min(frt2.client_paid_date)::date pago, ${ref} as data_carga
  from contracts c
  join financial_receivable_titles frt on frt.contract_id = c.id
  left join financial_receipt_titles frt2 on frt2.financial_receivable_title_id = frt.id
  left join financers_natures fn on fn.id = frt2.financer_nature_id
  where ${statusWhere}
    and frt.title like '%FAT%'
    and frt.deleted = 'False'
    and frt.renegotiated = 'False'
    and frt.bill_title_id is null
    and (fn.title is null or fn.title <> 'DF - TARIFA BAIXA DE TÍTULO')
    and ${finWindow('frt.expiration_date', ref)}
    and c.contract_number::text = any($1::text[])
  group by c.contract_number, frt.id, frt.expiration_date, c.cancellation_date
),
d as (
  select contract_number, venc,
    case when pago is not null and pago <= data_carga then pago end pago_ref,
    case when pago is not null and pago <= data_carga then pago - venc else data_carga - venc end atraso
  from fat
)
select contract_number,
  count(*) faturas,
  max(atraso) filter (where atraso > 0) pior_atraso_dias,
  max(atraso) filter (where atraso > 0 and pago_ref is null) pior_aberto_dias,
  count(*) filter (where pago_ref is null) em_aberto,
  count(*) filter (where pago_ref < venc) pagas_antes,
  count(*) filter (where pago_ref = venc) pagas_no_dia
from d
group by contract_number
`

// Desbloqueio por confiança, uma vez por fatura. A fatura é a do último
// bloqueio automático antes do desbloqueio. Bloqueio indevido (a fatura já
// estava paga antes do dia do bloqueio — falha de processo, P-1) não conta e
// vai em trust_falhas. Desbloqueio sem bloqueio anterior conta sozinho.
export const finTrustSql = (ref, statusWhere) => `
with desb as (
  select c.id contract_id, c.contract_number, ce.id ev_id, ce."date" ts
  from contracts c
  join contract_events ce on ce.contract_id = c.id
  where ${statusWhere}
    and ce.description in ${TRUST_UNLOCK_SQL}
    and ${finWindow('ce."date"', ref)}
    and c.contract_number::text = any($1::text[])
),
lig as (
  select d.*, b.fatura, b.dia_bloqueio
  from desb d
  left join lateral (
    select (regexp_match(cb.description, 'Nº\\s*(\\S+?)\\.\\s*Realizado'))[1] fatura, cb."date"::date dia_bloqueio
    from contract_events cb
    where cb.contract_id = d.contract_id
      and cb.description ilike 'Contrato bloqueado por possuir títulos em atraso%'
      and cb."date" <= d.ts
    order by cb."date" desc
    limit 1
  ) b on true
),
cls as (
  select l.contract_number, coalesce(l.fatura, 'ev' || l.ev_id::text) chave, l.ts::date dia,
    coalesce((
      select min(frt2.client_paid_date)::date < l.dia_bloqueio
      from financial_receivable_titles frt
      join financial_receipt_titles frt2 on frt2.financial_receivable_title_id = frt.id
      where frt.contract_id = l.contract_id and frt.title = l.fatura and frt.deleted = 'False'
    ), false) falha
  from lig l
),
por_fatura as (
  select contract_number, chave, min(dia) dia, bool_and(falha) falha
  from cls
  group by contract_number, chave
)
select contract_number,
  count(*) filter (where not falha) trust_releases,
  count(*) filter (where falha) trust_falhas,
  array_remove(array_agg(distinct case when not falha then to_char(dia, 'YYYY-MM') end), null) meses
from por_fatura
group by contract_number
`

// Renegociação: uma vez por fatura renegociada, pelo vencimento da fatura.
// Renegociação pela DATA DO ACORDO (financial_renegotiations.date), não pelo
// vencimento da fatura. O vínculo fatura ↔ acordo é financial_renegotiation_titles:
// type 0 = fatura de ORIGEM (a que foi renegociada), type 1 = fatura GERADA. A
// gerada pode ser renegociada de novo depois; aí ela aparece como type 0 do
// acordo seguinte — por isso só type 0 conta. Um evento por acordo (fr.id).
export const finRenegSql = (ref, statusWhere) => `
select c.contract_number, count(distinct fr.id) renegotiations,
  array_agg(distinct to_char(fr.date, 'YYYY-MM')) meses
from contracts c
join financial_receivable_titles frt on frt.contract_id = c.id
join financial_renegotiation_titles rt on rt.financial_receivable_title_id = frt.id
  and rt.type = 0 and coalesce(rt.deleted, false) = false
join financial_renegotiations fr on fr.id = rt.financial_renegotiation_id
  and coalesce(fr.deleted, false) = false
where ${statusWhere}
  and frt.title like '%FAT%' and frt.deleted = 'False'
  and ${finWindow('fr.date', ref)}
  and c.contract_number::text = any($1::text[])
group by c.contract_number
`

// ─── Coorte (Cancelados) — base compartilhada pelas queries gêmeas ─────
// Espelha cohort.mjs. As colunas/joins são iguais para ativos e cancelados;
// só o filtro de v_status muda ({{statusFilter}}). "Forma de pagamento" já usa
// contract_types (migração de payment_forms).
// Cidade/Bairro da coorte = endereço do CONTRATO (contracts.people_address_id →
// people_addresses); sem endereço no contrato, o cadastro do cliente (people).
// O endereço da conexão (authentication_contracts), que a base ativa usa, é
// apagado no cancelamento; nos ativos, o do contrato coincide com ele em quase
// todos os contratos (medido em 22/12/2026). Cidade e bairro vêm sempre da
// MESMA fonte, para não misturar endereços.
const COHORT_ADDRESS_COLUMNS = `case when pa.id is not null then pa.city else p.city end city,
  case when pa.id is not null then pa.neighborhood else p.neighborhood end neighborhood`
const COHORT_ADDRESS_JOIN = `left join people_addresses pa on pa.id = c.people_address_id`

const COHORT_BASE_COLUMNS = `
  p.id client_id, p.name client_name, p.gender client_gender, p.birth_date client_birth,
  p2.name seller_name, p2.gender seller_gender, p2.birth_date seller_birth, p2.created seller_admitted,
  c.contract_number, c.created created_contract, c.cancellation_date, c.cancellation_motive,
  p.insignia_id,
  pf.title payment_form, sp.selling_price, sp.title plan_name,
  ${COHORT_ADDRESS_COLUMNS},
  -- C4/D7: só o TIPO de pessoa, nunca o documento (até 11 dígitos = PF, 12 a 14 = PJ)
  case when length(regexp_replace(coalesce(p.tx_id, ''), '\\D', '', 'g')) = 0 then null
       when length(regexp_replace(coalesce(p.tx_id, ''), '\\D', '', 'g')) <= 11 then 'pf'
       when length(regexp_replace(coalesce(p.tx_id, ''), '\\D', '', 'g')) <= 14 then 'pj' end person_type
`
const COHORT_BASE_JOINS = `
from contracts c
left join contract_service_tags cst on cst.contract_id = c.id
left join service_products sp on sp.id = cst.service_product_id
left join people p on p.id = c.client_id
left join people p2 on p2.id = c.seller_1_id
left join contract_types pf on pf.id = c.contract_type_id
${COHORT_ADDRESS_JOIN}
`

// ─────────────────────────────────────────────────────────────────────────
// Catálogo — uma entrada por query, na mesma ordem em que aparecem no ETL.
// `id` casa com o antigo nome da constante (ex.: 'Q_TOTALS').
// `engine` agrupa no catálogo; `db` indica o banco; `params` documenta os
// placeholders posicionais para a UI.
// ─────────────────────────────────────────────────────────────────────────
export const QUERIES = [
  // ── Base / Totais ──────────────────────────────────────────
  {
    id: 'Q_TOTALS', engine: 'base', db: 'postgres',
    title: 'Totais gerais',
    description: 'Contagem de clientes, contratos e MRR da base ativa. O MRR exclui os tipos de contrato não faturados (cortesia e adequação de condomínio), que contam como cliente mas não geram receita.',
    params: [],
    sql: `
select count(distinct p.id) clients, count(distinct c.id) contracts,
       -- Cortesia e afins continuam contando como cliente/contrato, mas o preço
       -- de tabela deles NÃO entra no MRR: não há fatura por trás.
       coalesce(sum(sp.selling_price::numeric)
         filter (where pf.title is null or pf.title <> all (${NON_BILLED_SQL})), 0) mrr
${BASE_FROM}
`,
  },
  {
    id: 'Q_BY_CITY', engine: 'base', db: 'postgres',
    title: 'Contratos e MRR por cidade',
    description: 'Top 30 cidades por número de contratos.',
    params: [],
    sql: `
select ac.city, count(distinct c.id) contracts, coalesce(sum(sp.selling_price::numeric),0) mrr
${BASE_FROM}
group by ac.city order by contracts desc limit 30
`,
  },
  {
    id: 'Q_PAYFORMS', engine: 'base', db: 'postgres',
    title: 'Formas de pagamento (tipo de contrato)',
    description: 'Lista distinta de "forma de pagamento" = tipo de contrato (contract_types) em uso na base ativa, para a config dinâmica do indicador.',
    params: [],
    sql: `select distinct pf.title title ${BASE_FROM} and pf.title is not null order by pf.title`,
  },
  {
    id: 'Q_SAMPLE', engine: 'base', db: 'postgres',
    title: 'Amostra de clientes (identidade real)',
    description:
      'Seleção de clientes/contratos da base. Em modo amostra usa `order by random() limit $1`; em base completa, sem limite. O token {{sampleClause}} é resolvido pelo ETL conforme a execução.',
    params: ['$1 = tamanho da amostra (apenas no modo amostra)'],
    sql: `
select
  p.id client_id, p.name client_name, p.gender client_gender, p.birth_date client_birth,
  p2.name seller_name, p2.gender seller_gender, p2.birth_date seller_birth, p2.created seller_admitted,
  c.contract_number, c.created created_contract,
  pf.title payment_form,
  sp.title plan_name, sp.selling_price,
  ac.city, ac.neighborhood, ac.street, ac.street_number, ac.state,
  p.tx_id cpf_cnpj, p.phone, p.email, ac.lat, ac.lng,
  p.insignia_id
${BASE_FROM}
{{sampleClause}}
`,
  },
  {
    id: 'Q_PERSON_SEGMENT', engine: 'base', db: 'postgres',
    title: 'Segmento por cliente (internet × telefonia)',
    description: 'Para cada cliente com contrato não cancelado: tem internet (contrato com conexão) e tem telefonia (tipo 19). Alimenta o filtro de Segmento.',
    params: [],
    sql: `
select c.client_id,
  bool_or(c.contract_type_id is distinct from ${PHONE_CONTRACT_TYPE_ID} and x.contract_id is not null) has_internet,
  bool_or(c.contract_type_id = ${PHONE_CONTRACT_TYPE_ID}) has_phone
from contracts c
left join (select distinct contract_id from authentication_contracts) x on x.contract_id = c.id
where c.v_status <> 'Cancelado'
group by c.client_id
`,
  },
  {
    id: 'Q_RADIO_CONTRACTS', engine: 'base', db: 'postgres',
    title: 'Contratos de rádio (operação vendida)',
    description: 'Contratos das 4 cidades vendidas cujo equipamento mais recente é antena. Usado para tirar as retiradas desses contratos.',
    params: [],
    sql: `
select c.contract_number
from contracts c
where c.id = any (array(${RADIO_CONTRACT_IDS}))
`,
  },
  {
    id: 'Q_MONTHLY_OK', engine: 'base', db: 'postgres',
    title: 'Série mensal de adimplência',
    description: 'Faturas por mês (on_time / late / overdue) da base inteira.',
    params: [],
    sql: `
select ym,
  count(*) filter (where st = 'on_time') on_time,
  count(*) filter (where st = 'late')    late,
  count(*) filter (where st = 'overdue') overdue
from (
  select to_char(date_trunc('month', frt.issue_date), 'YYYY-MM') ym, ${INV_STATUS} st
  ${INV_BASE('')}
) q
group by ym order by ym
`,
  },

  // ── Comercial — listas distintas (base inteira) ────────────
  {
    id: 'Q_COMM_SELLERS', engine: 'comercial', db: 'postgres',
    title: 'Vendedores (distintos + contagem)',
    description: 'Vendedores distintos com nº de contratos, para o config comercial.',
    params: [],
    sql: `select coalesce(p2.name,'(sem vendedor)') v, count(distinct c.id) n ${BASE_FROM} group by 1 order by n desc`,
  },
  {
    id: 'Q_COMM_PLANS', engine: 'comercial', db: 'postgres',
    title: 'Planos (distintos + contagem)',
    description: 'Planos distintos com nº de contratos.',
    params: [],
    sql: `select coalesce(sp.title,'(sem plano)') v, count(distinct c.id) n ${BASE_FROM} group by 1 order by n desc`,
  },
  {
    id: 'Q_COMM_VALUES', engine: 'comercial', db: 'postgres',
    title: 'Valores de mensalidade (distintos + contagem)',
    description: 'Valores de venda distintos com nº de contratos.',
    params: [],
    sql: `select coalesce(sp.selling_price::numeric,0) v, count(distinct c.id) n ${BASE_FROM} group by 1 order by n desc`,
  },
  {
    id: 'Q_COMM_CITIES', engine: 'comercial', db: 'postgres',
    title: 'Cidades (distintas + contagem)',
    description: 'Cidades distintas com nº de contratos.',
    params: [],
    sql: `select coalesce(ac.city,'(s/ cidade)') v, count(distinct c.id) n ${BASE_FROM} group by 1 order by n desc`,
  },
  {
    id: 'Q_COMM_HOODS', engine: 'comercial', db: 'postgres',
    title: 'Bairros (distintos por cidade + contagem)',
    description: 'Bairros distintos com nº de contratos, na chave "Cidade · Bairro" (C1, 09/11/2026): bairros de mesmo nome em cidades diferentes são índices diferentes. Mesmas fallbacks do ETL.',
    params: [],
    sql: `select coalesce(nullif(btrim(ac.city), ''), 'Não informado') || ' · ' || coalesce(nullif(btrim(ac.neighborhood), ''), '(s/ bairro)') v, count(distinct c.id) n ${BASE_FROM} group by 1 order by n desc`,
  },
  {
    id: 'Q_COMM_CHANNEL', engine: 'comercial', db: 'postgres',
    title: 'Canal de venda por contrato (C6)',
    description: 'Setor do vendedor 1 do contrato no CRM (Vendedor Externo / Vendedor Interno / Corporativo; vazio = sem canal), a mesma fonte do projeto SLA BKO. Usada pelo ETL e pela coorte de cancelados.',
    params: ['$1 = contract_numbers (text[])'],
    sql: `
select c.contract_number,
  (select isc.title from people_crm_informations pci
     join industry_sectors isc on isc.id = pci.industry_sector_id
    where pci.person_id = c.seller_1_id limit 1) setor
from contracts c
where c.contract_number::text = any($1::text[])
`,
  },
  {
    id: 'Q_COMM_CGENDER', engine: 'comercial', db: 'postgres',
    title: 'Gênero do cliente (distinto + contagem)',
    description: 'Gêneros de cliente distintos com nº de contratos.',
    params: [],
    sql: `select coalesce(p.gender::text,'(sem gênero)') v, count(distinct c.id) n ${BASE_FROM} group by 1 order by n desc`,
  },
  {
    id: 'Q_COMM_SGENDER', engine: 'comercial', db: 'postgres',
    title: 'Gênero do vendedor (distinto + contagem)',
    description: 'Gêneros de vendedor distintos com nº de contratos.',
    params: [],
    sql: `select coalesce(p2.gender::text,'(sem gênero)') v, count(distinct c.id) n ${BASE_FROM} group by 1 order by n desc`,
  },

  // ── Connection Engine ──────────────────────────────────────
  {
    id: 'Q_CONN_AGG', engine: 'conexao', db: 'postgres',
    title: 'Modelos de equipamento por contrato',
    description: 'Modelos distintos alocados por contrato (filtrado à amostra).',
    params: ['$1 = contract_numbers (text[])'],
    sql: `
select c.contract_number, array_agg(distinct p.title) models
${EQUIP_FROM} and c.contract_number::text = any($1::text[])
group by c.contract_number
`,
  },
  {
    id: 'Q_CONN_MODELS', engine: 'conexao', db: 'postgres',
    title: 'Modelos de equipamento (distintos)',
    description: 'Lista de modelos distintos (base inteira) para config.',
    params: [],
    sql: `select p.title v, count(*) n ${EQUIP_FROM} group by p.title order by n desc`,
  },

  // ── Field Engine — manutenção ──────────────────────────────
  {
    id: 'Q_FIELD_PROT', engine: 'field', db: 'postgres',
    title: 'Protocolos / SLA de manutenção por contrato',
    description: 'Contagem de protocolos, atrasos de SLA e SLA médio (nível protocolo). Só reparo feito pela equipe de campo: tipos em FIELD_MAINT_CODES e equipe em FIELD_TEAMS (ver comentário do escopo).',
    params: ['$1 = contract_numbers (text[])'],
    sql: `
select contract_number,
  count(*) protocol_count,
  count(*) filter (where late) sla_late_count,
  round(avg(sla_days) filter (where sla_days is not null)::numeric, 2) avg_sla_days
from (
  select a.id pid, c.contract_number,
    (max(a.conclusion_date) > max(ai.responsible_final_date))
      or (max(a.conclusion_date) is null and max(ai.responsible_final_date) < now()) late,
    case when max(a.conclusion_date) is not null
      then extract(epoch from (max(a.conclusion_date) - max(a.created))) / 86400.0 end sla_days
  ${FIELD_FROM} ${FIELD_TEAM_JOIN} ${FIELD_WHERE}
    and c.contract_number::text = any($1::text[])
  group by a.id, c.contract_number
) q
group by contract_number
`,
  },
  {
    id: 'Q_FIELD_SCHED', engine: 'field', db: 'postgres',
    title: 'Agendamentos e técnicos de manutenção por contrato',
    description: 'Nº de visitas agendadas (horários de 30 min seguidos do mesmo protocolo contam 1) e técnicos por contrato.',
    params: ['$1 = contract_numbers (text[])'],
    sql: schedVisitsSql(`
${FIELD_FROM} ${FIELD_TEAM_JOIN} ${FIELD_SCHED_JOIN} ${FIELD_WHERE}
  and c.contract_number::text = any($1::text[])
`),
  },
  {
    id: 'Q_FIELD_REAG', engine: 'field', db: 'postgres',
    title: 'Reagendamentos sem improdutiva — manutenção',
    description: 'Por contrato, os protocolos do escopo com mais reagendamentos (relatos "Reagendado para …") do que improdutivas registradas. −1 por protocolo (PMO, 26/12/2026).',
    params: ['$1 = contract_numbers (text[])'],
    sql: reagSql(`${FIELD_FROM} ${FIELD_TEAM_JOIN} ${REAG_LATERAL} ${FIELD_WHERE}
  and c.contract_number::text = any($1::text[])`),
  },
  {
    id: 'Q_FIELD_IMPROD', engine: 'field', db: 'postgres',
    title: 'Improdutivas de manutenção por contrato',
    description: 'Visitas improdutivas por código de motivo (MAN/INST/OPER no texto do relato), por contrato, nos protocolos de manutenção do escopo, inclusive os cancelados. Conta 1 por visita (protocolo × dia) e código. O peso de cada código está em src/utils/improdutive.ts.',
    params: ['$1 = contract_numbers (text[])'],
    sql: `
select c.contract_number, ${IMPROD_CODE_SQL} codigo, ${IMPROD_COUNT_SQL} n
${FIELD_FROM} ${FIELD_TEAM_JOIN}
join reports r on r.assignment_id = a.id
${FIELD_WHERE_IMPROD}
  and ${IMPROD_CODE_SQL} is not null
  and c.contract_number::text = any($1::text[])
group by 1, 2
`,
  },
  {
    id: 'Q_FIELD_PREVENT', engine: 'field', db: 'postgres',
    title: 'Preventivos executados por contrato',
    description: 'Meses distintos com protocolo de prevenção executado (agendado no campo, concluído, não cancelado), pelo mês da conclusão, na janela móvel. Conta a favor na Manutenção (PMO, 26/12/2026).',
    params: ['$1 = contract_numbers (text[])'],
    sql: fieldPreventSql(activeWindow('a.conclusion_date'), "c.v_status <> 'Cancelado'"),
  },
  {
    id: 'Q_FIELD_CLIENT_REQ', engine: 'field', db: 'postgres',
    title: 'Agendamento a pedido do cliente (M7) por contrato',
    description: 'Protocolos de manutenção a pedido do cliente (checklist; sem checklist, a máscara do relato; a partir de CHECKLIST_ONLY_FROM só o checklist) e o desfecho: atendido no dia (ok) ou falha nossa (falha). Traz os atrasos perdoados e a média de SLA sem os protocolos a pedido do cliente.',
    params: ['$1 = contract_numbers (text[])'],
    sql: clientRequestSql(`${FIELD_FROM} ${FIELD_TEAM_JOIN} ${FIELD_WHERE}
  and c.contract_number::text = any($1::text[])`),
  },
  {
    id: 'Q_FIELD_REASONS', engine: 'field', db: 'postgres',
    title: 'Motivos de manutenção por contrato',
    description: 'Categorias (1-4) distintas por contrato.',
    params: ['$1 = contract_numbers (text[])'],
    sql: `
select contract_number, array_remove(array_agg(distinct cat), null) reasons
from (
  select c.contract_number, unnest(array[ssc1.title, ssc2.title, ssc3.title, ssc4.title]) cat
  ${FIELD_FROM} ${FIELD_TEAM_JOIN} ${FIELD_CAT_JOIN} ${FIELD_WHERE}
    and c.contract_number::text = any($1::text[])
) q
where cat is not null and cat <> ''
group by contract_number
`,
  },
  {
    id: 'Q_FIELD_REASON_LIST', engine: 'field', db: 'postgres',
    title: 'Motivos de manutenção (distintos)',
    description: 'Lista distinta de motivos (base inteira) para config.',
    params: [],
    sql: `
select cat v, count(distinct pid) n from (
  select a.id pid, unnest(array[ssc1.title, ssc2.title, ssc3.title, ssc4.title]) cat
  ${FIELD_FROM} ${FIELD_TEAM_JOIN} ${FIELD_CAT_JOIN} ${FIELD_WHERE}
) q where cat is not null and cat <> '' group by cat order by n desc
`,
  },
  {
    id: 'Q_FIELD_TECH_LIST', engine: 'field', db: 'postgres',
    title: 'Técnicos de manutenção (distintos)',
    description: 'Lista distinta de técnicos (base inteira) para config.',
    params: [],
    sql: `
select p2.name v, count(distinct a.id) n
${FIELD_FROM} ${FIELD_TEAM_JOIN} ${FIELD_SCHED_JOIN} ${FIELD_WHERE} and p2.id is not null
group by p2.name order by n desc
`,
  },

  // ── Installation Engine — instalação (ATV) ─────────────────
  {
    id: 'Q_INST_PROT', engine: 'instalacao', db: 'postgres',
    title: 'Protocolos / SLA de instalação por contrato',
    description: 'Protocolos e atraso de SLA (nível protocolo). M12: o prazo é medido até a 1ª alocação do patrimônio (sem alocação, o encerramento). Protocolo com improdutiva por chuva não conta como atrasado (PMO, 27/12/2026). SLA médio e venda→agenda seguem na saída, só informativos (M8).',
    params: ['$1 = contract_numbers (text[])'],
    sql: `
select contract_number,
  count(*) protocol_count,
  count(*) filter (where late and not chuva) sla_late_count,
  round(avg(sla_days) filter (where sla_days is not null)::numeric, 2) avg_sla_days,
  round(avg(s2a_days) filter (where s2a_days is not null)::numeric, 2) sale_to_schedule_days
from (
  select a.id pid, c.contract_number,
    -- M12: o prazo é medido até a 1ª alocação do patrimônio (sem alocação, o encerramento)
    (coalesce(${INST_ALLOC_SQL('a.id')}, max(a.conclusion_date)) > max(ai.responsible_final_date))
      or (coalesce(${INST_ALLOC_SQL('a.id')}, max(a.conclusion_date)) is null and max(ai.responsible_final_date) < now()) late,
    -- Chuva (PMO, 27/12/2026): protocolo com improdutiva por chuva não conta como atrasado
    ${INST_RAIN_SQL} chuva,
    case when max(a.conclusion_date) is not null
      then extract(epoch from (max(a.conclusion_date) - max(a.created))) / 86400.0 end sla_days,
    case when min(sds.begin_date) is not null
      then extract(epoch from (min(sds.begin_date) - max(c.created))) / 86400.0 end s2a_days
  ${FIELD_FROM} ${FIELD_SCHED_JOIN} ${INST_WHERE}
    and c.contract_number::text = any($1::text[])
  group by a.id, c.contract_number
) q
group by contract_number
`,
  },
  {
    id: 'Q_INST_SCHED', engine: 'instalacao', db: 'postgres',
    title: 'Agendamentos e técnicos de instalação por contrato',
    description: 'Nº de visitas agendadas de instalação (horários de 30 min seguidos do mesmo protocolo contam 1) e técnicos por contrato.',
    params: ['$1 = contract_numbers (text[])'],
    sql: schedVisitsSql(`
${FIELD_FROM} ${FIELD_SCHED_JOIN} ${INST_WHERE}
  and c.contract_number::text = any($1::text[])
`),
  },
  {
    id: 'Q_INST_REAG', engine: 'instalacao', db: 'postgres',
    title: 'Reagendamentos sem improdutiva — instalação',
    description: 'Por contrato, os protocolos de instalação com mais reagendamentos (relatos "Reagendado para …") do que improdutivas registradas. −1 por protocolo (PMO, 26/12/2026).',
    params: ['$1 = contract_numbers (text[])'],
    sql: reagSql(`${FIELD_FROM} ${REAG_LATERAL} ${INST_WHERE}
  and c.contract_number::text = any($1::text[])`),
  },
  {
    id: 'Q_INST_IMPROD', engine: 'instalacao', db: 'postgres',
    title: 'Improdutivas de instalação por contrato',
    description: 'Visitas improdutivas por código de motivo (INST/MAN/OPER no texto do relato), por contrato, nos protocolos de instalação (ATV), inclusive os cancelados. Conta 1 por visita (protocolo × dia) e código. O peso de cada código está em src/utils/improdutive.ts.',
    params: ['$1 = contract_numbers (text[])'],
    sql: `
select c.contract_number, ${IMPROD_CODE_SQL} codigo, ${IMPROD_COUNT_SQL} n
${FIELD_FROM}
join reports r on r.assignment_id = a.id
${INST_WHERE_IMPROD}
  and ${IMPROD_CODE_SQL} is not null
  and c.contract_number::text = any($1::text[])
group by 1, 2
`,
  },
  {
    id: 'Q_INST_JOURNEY', engine: 'instalacao', db: 'postgres',
    title: 'Jornada da 1ª instalação por contrato (M8/M12)',
    description: 'Só a 1ª instalação do contrato (1º protocolo ATV não cancelado): canal do vendedor, CPF (cruzamento com o uMov), cadastro do contrato, abertura, ação de agendar (1º relato de agendamento) e 1ª alocação do patrimônio. As horas e o A1 do uMov são calculados no ETL.',
    params: ['$1 = contract_numbers (text[])'],
    sql: installJourneySql({
      scope: 'c.contract_number::text = any($1::text[])',
      window: activeWindow('p.aberto'),
    }),
  },
  {
    id: 'Q_UMOV_SALES', engine: 'instalacao', db: 'postgres',
    title: 'Vendas para o cruzamento com o uMov (M8)',
    description: 'Todos os contratos com protocolo de instalação (ATV) cadastrados desde $1, de qualquer status — inclusive cancelados antes de agendar. Servem só para a regra "um pedido gera uma venda" do SLA BKO: o ciclo do uMov fica com a 1ª venda cadastrada, mesmo que ela tenha sido cancelada. Sem isso, a venda refeita herdava o envio da cancelada (conferido em 09/11/2026 contra o dashboard comercial: 142 casos).',
    params: ['$1 = data inicial (cadastro do contrato)'],
    sql: `
select c.contract_number,
  to_char(c.created, 'YYYY-MM-DD HH24:MI:SS') contrato_criado,
  (select isc.title from people_crm_informations pci
     join industry_sectors isc on isc.id = pci.industry_sector_id
    where pci.person_id = c.seller_1_id limit 1) canal,
  regexp_replace(coalesce(p.tx_id, ''), '\\D', '', 'g') cpf
from contracts c
left join people p on p.id = c.client_id
where c.created >= $1::date
  and exists (select 1 from contract_service_tags cst
              join assignment_incidents ai on ai.contract_service_tag_id = cst.id
              join incident_types it on it.id = ai.incident_type_id
              where cst.contract_id = c.id and it.code like 'ATV%')
`,
  },
  {
    id: 'Q_INST_TECH_LIST', engine: 'instalacao', db: 'postgres',
    title: 'Técnicos de instalação (distintos)',
    description: 'Lista distinta de técnicos de instalação (base inteira).',
    params: [],
    sql: `
select p2.name v, count(distinct a.id) n
${FIELD_FROM} ${FIELD_SCHED_JOIN} ${INST_WHERE} and p2.id is not null
group by p2.name order by n desc
`,
  },

  // ── Relationship Engine — relacionamento ───────────────────
  {
    id: 'Q_REL_PROT', engine: 'relacionamento', db: 'postgres',
    title: 'Protocolos de relacionamento por contrato',
    description: 'Protocolos, recorrência, atraso de SLA e ameaças de cancelamento.',
    params: ['$1 = contract_numbers (text[])'],
    sql: `
select contract_number,
  count(*) protocol_count,
  round(avg(rec_days)::numeric, 1) recurrence_days,
  round(avg(overage_h)::numeric, 2) avg_overage_hours,
  count(*) filter (where is_threat) cancel_threats
from (
  select a.id pid, c.contract_number,
    extract(epoch from (max(a.created) - max(c.created))) / 86400.0 rec_days,
    greatest(0, extract(epoch from (max(a.conclusion_date) - max(ai.responsible_final_date))) / 3600.0) overage_h,
    bool_or(it.id in ${CANCEL_IDS}) is_threat
  ${REL_FROM} ${REL_WHERE}
    and c.contract_number::text = any($1::text[])
  group by a.id, c.contract_number
) q
group by contract_number
`,
  },
  {
    id: 'Q_REL_DIM', engine: 'relacionamento', db: 'postgres',
    title: 'Tipos de protocolo e atendentes por contrato',
    description: 'Tipos de protocolo e nomes de atendentes distintos por contrato.',
    params: ['$1 = contract_numbers (text[])'],
    sql: `
select c.contract_number,
  array_remove(array_agg(distinct it.title), null) protocol_types,
  array_remove(array_agg(distinct p2.name), null) attendant_names
${REL_FROM} ${REL_WHERE}
  and c.contract_number::text = any($1::text[])
group by c.contract_number
`,
  },
  {
    id: 'Q_REL_TYPE_LIST', engine: 'relacionamento', db: 'postgres',
    title: 'Tipos de protocolo (distintos)',
    description: 'Lista distinta de tipos de protocolo (base inteira).',
    params: [],
    sql: `select it.title v, count(distinct a.id) n ${REL_FROM} ${REL_WHERE} and it.title is not null group by it.title order by n desc`,
  },
  {
    id: 'Q_REL_ATT_LIST', engine: 'relacionamento', db: 'postgres',
    title: 'Atendentes (distintos)',
    description: 'Lista distinta de atendentes (base inteira).',
    params: [],
    sql: `select p2.name v, count(distinct a.id) n ${REL_FROM} ${REL_WHERE} and p2.id is not null group by p2.name order by n desc`,
  },

  // ── Suporte Engine — suporte ───────────────────────────────
  {
    id: 'Q_SUP_PROT', engine: 'suporte', db: 'postgres',
    title: 'Acionamentos remotos (Suporte + COR) por contrato',
    description: 'Acionamentos técnicos (código MNT ou MDP) na janela móvel (12 meses fechados + o mês corrente) resolvidos por Suporte ou COR, sem agenda de campo, com a lista dos protocolos.',
    params: ['$1 = contract_numbers (text[])'],
    sql: SUP_SQL(
      ACTIVE_WIN_START,
      `\n    and a.created < ${winEnd(ACTIVE_REF)}`,
      "c.v_status <> 'Cancelado'",
    ),
  },

  // ── Coorte mensal — conexões provisionadas (MariaDB) ─────────
  {
    id: 'Q_MARIA_CONEXOES_MES', engine: 'mensal', db: 'mariadb',
    title: 'Conexões no último dia de cada mês (MariaDB)',
    description:
      'Snapshot diário AGREGADO de conexões provisionadas (uma linha por dia/cidade/bairro/site). Serve de denominador operacional: é o número de conexões que a operação reconhece. Não tem identidade de contrato, então não se junta a score — para isso use a reconstrução do ELLEVEN (Q_ASOF_BASE), que fica ~2% acima por contar contrato sem conexão provisionada (suspenso, bloqueado, sem registro de autenticação). Cobertura começa em 03/03/2026.',
    params: [],
    sql: `
select date(acd.\`date\`) dia, sum(acd.total) conexoes
from DB_Applicattion.Autentication_Contracts_Daily acd
where date(acd.\`date\`) in (
  select max(date(\`date\`))
  from DB_Applicattion.Autentication_Contracts_Daily
  group by year(\`date\`), month(\`date\`)
)
group by dia
order by dia
`,
  },
  {
    id: 'Q_MARIA_CONEXOES_BAIRRO', engine: 'mensal', db: 'mariadb',
    title: 'Conexões por bairro no último dia de cada mês (MariaDB)',
    description:
      'Mesmo snapshot, quebrado por cidade/bairro. É o denominador que faltava para calcular TAXA de cancelamento por bairro — sem ele só dá para dizer "% dos cancelamentos veio daqui", que confunde bairro grande com bairro problemático.',
    params: [],
    sql: `
select date(acd.\`date\`) dia, acd.city, acd.neighborhood, sum(acd.total) conexoes
from DB_Applicattion.Autentication_Contracts_Daily acd
where date(acd.\`date\`) in (
  select max(date(\`date\`))
  from DB_Applicattion.Autentication_Contracts_Daily
  group by year(\`date\`), month(\`date\`)
)
group by dia, acd.city, acd.neighborhood
order by dia, conexoes desc
`,
  },

  {
    id: 'Q_MARIA_CONEXOES_ULTIMO_DIA', engine: 'mensal', db: 'mariadb',
    title: 'Conexões no dia mais recente disponível (MariaDB)',
    description:
      'Denominador do MÊS EM CURSO, que ainda não tem último dia. Pega a foto mais recente do snapshot diário — na prática a de ontem, porque a carga roda perto da meia-noite. Devolve a data junto para a tela poder dizer de quando é o número em vez de deixar o usuário supor que é de hoje.',
    params: [],
    sql: `
select date(acd.\`date\`) dia, sum(acd.total) conexoes
from DB_Applicattion.Autentication_Contracts_Daily acd
where date(acd.\`date\`) = (select max(date(\`date\`)) from DB_Applicattion.Autentication_Contracts_Daily)
group by dia
`,
  },

  // ── Network Engine — massivas (MariaDB) × infra (PostgreSQL) ─
  {
    id: 'Q_MARIA_SPLITTER', engine: 'rede', db: 'mariadb',
    title: 'Massivas por splitter e mês (MariaDB)',
    description: 'Massivas fechadas, sem as canceladas e sem as classificadas como "Erro de Abertura", por splitter_code e mês do evento (identificação, ou abertura sem identificação): quantidade, minutos fora do ar somados e atraso somado das que estouraram o prazo. A janela de 12 meses (até a carga, ou até o cancelamento) e a tabela de eventos são aplicadas no ETL (scripts/net/networkJoin.mjs). Até 26/12/2026 era um agregado de todo o histórico por splitter.',
    params: [],
    sql: `
select mhs.splitter_code,
  date_format(coalesce(mh.event_identified_at, mh.opened_at), '%Y-%m') ym,
  count(*) massive_count,
  sum(timestampdiff(minute, coalesce(mh.event_identified_at, mh.opened_at), mh.closed_at)) offline_sum_min,
  sum(case when mh.closed_at > mh.expected_close_at then timestampdiff(minute, mh.expected_close_at, mh.closed_at) else 0 end) overage_sum_min,
  sum(case when mh.closed_at > mh.expected_close_at then 1 else 0 end) overage_n
from DB_Massives.massiva_history mh
join DB_Massives.massiva_history_splitters mhs on mhs.massiva_history_id = mh.id
where mhs.splitter_code is not null and mh.closed_at is not null
  -- Não é evento (26/12/2026): massiva cancelada (erro de abertura, duplicada,
  -- cancelada para refazer) e massiva encerrada com classificação "Erro de Abertura".
  and coalesce(mh.status, '') <> 'cancelada'
  and coalesce(mh.classificacao, '') <> 'Erro de Abertura'
group by mhs.splitter_code, ym
`,
  },
  {
    id: 'Q_MARIA_CSAT', engine: 'relacionamento', db: 'mariadb',
    title: 'CSAT da Native por telefone (MariaDB)',
    description:
      'Última nota e contagem de respostas da pesquisa da URA (relatório 107 da Native, tabela API_WebDeveloper.db_native_avaliations), agregadas por TELEFONE normalizado. O casamento telefone → contrato acontece no ETL (scripts/fetch-clients.mjs), não aqui: a base de contratos vem do PostgreSQL. Janela de 180 dias — a régua de plano de ação corta por dias dentro dela.',
    params: [],
    sql: `
-- Dedupe por atendimento: numa transferência a MESMA nota aparece nas duas
-- pernas. O filtro de 10 dígitos já tira a perna do ramal interno (4 dígitos,
-- 2.279 linhas em 21/12/2026); o row_number cobre os 11 casos que sobram.
with linhas as (
  select cod_atendimento, nom_pergunta, cast(nom_valor as unsigned) nota, dat_resposta,
         regexp_replace(num_telefone, '[^0-9]', '') d,
         row_number() over (partition by cod_atendimento, nom_pergunta order by dat_resposta) rn_at
  from API_WebDeveloper.db_native_avaliations
  where origem = 'native_relatorio_107'
    and nom_valor regexp '^[1-5]$'
    and dat_resposta >= date_sub(now(), interval 180 day)
    and length(regexp_replace(num_telefone, '[^0-9]', '')) >= 10
),
-- Normaliza para DDD + 8 dígitos finais. Casa 43,8% dos telefones contra a
-- base (1.805 de 4.125 em 21/12/2026); comparar os 10 últimos dígitos casa só
-- 38,4%, porque um lado guarda o 9 do celular e o outro nem sempre.
-- Celular e fixo não colidem: o 8º dígito final de celular é 8 ou 9, o de fixo
-- vai de 2 a 5.
tel as (
  select nota, dat_resposta, concat(left(sd, 2), right(sd, 8)) telefone
  from (select nota, dat_resposta,
               case when length(d) in (12, 13) and left(d, 2) = '55' then substr(d, 3) else d end sd
        from linhas where rn_at = 1) x
),
ord as (
  select telefone, nota, dat_resposta,
         row_number() over (partition by telefone order by dat_resposta desc) rn
  from tel
)
select telefone,
       max(case when rn = 1 then nota end) ultima_nota,
       max(case when rn = 1 then dat_resposta end) ultima_em,
       count(*) respostas,
       sum(nota <= 2) detratoras
from ord group by telefone
`,
  },
  {
    id: 'Q_NET_INFRA', engine: 'rede', db: 'postgres',
    title: 'Infra de rede dos clientes (PostgreSQL)',
    description: 'Site/concentrador/AP/splitter/slot/pon por CONTRATO (TODA a base passada, não só splitters com massiva). O cruzamento com massivas é feito no ETL por splitter_code, contrato a contrato (scripts/net/networkJoin.mjs). Até 10/12/2026 vinha por cliente e o contrato somava as massivas dos splitters de todos os contratos do cliente (RD1).',
    params: ['$1 = contract_numbers (text[])'],
    sql: `
select c.contract_number::text contract_number, as3.code splitter_code,
  as2.title site, ac2.title concentrator, aap.title access_point, as3.title splitter,
  ac.slot_olt slot, ac.port_olt pon, ac.id::text auth_id
from authentication_contracts ac
left join authentication_concentrators ac2 on ac2.id = ac.authentication_concentrator_id
left join authentication_access_points aap on aap.id = ac.authentication_access_point_id
left join contracts c on c.id = ac.contract_id
left join authentication_sites as2 on as2.id = ac2.authentication_site_id
left join authentication_splitter_ports asp on asp.authentication_contract_id = ac.id
left join authentication_splitters as3 on as3.id = asp.authentication_splitter_id
where c.contract_number::text = any($1::text[])
`,
  },
  {
    id: 'Q_NET_INFRA_CANCELLED', engine: 'rede', db: 'postgres',
    title: 'Infra de rede dos cancelados (histórico)',
    description:
      'Site/concentrador/AP/splitter/slot/pon dos contratos CANCELADOS via authentication_contract_connection_occurrences (histórico que sobrevive ao cancelamento, ao contrário de authentication_contracts). Cobre TODOS os cancelados passados; o cruzamento com massivas é feito no ETL por splitter_code.',
    params: ['$1 = contract_numbers (text[])'],
    sql: `
select c.contract_number, as3.code splitter_code,
  as2.title site, ac2.title concentrator, aap.title access_point, as3.title splitter,
  (t.authentication_data::jsonb->>'slot_olt') slot, (t.authentication_data::jsonb->>'port_olt') pon
from authentication_contract_connection_occurrences t
left join authentication_concentrators ac2 on ac2.id = t.authentication_concentrator_id
left join authentication_access_points aap on aap.id = t.authentication_access_point_id
left join contracts c on c.id = t.contract_id
left join authentication_sites as2 on as2.id = ac2.authentication_site_id
left join authentication_splitter_ports asp on asp.authentication_contract_id = t.contract_id
left join authentication_splitters as3 on as3.id = asp.authentication_splitter_id
where c.contract_number::text = any($1::text[])
`,
  },

  // ── Financeiro — faturas / renegociações / desbloqueios ────
  {
    id: 'Q_INV_AGG', engine: 'financeiro', db: 'postgres',
    title: 'Faturas por contrato',
    description: 'Faturas on_time / late / overdue e total por contrato (filtrado à amostra).',
    params: ['$1 = contract_numbers (text[])'],
    sql: `
select contract_number,
  count(*) filter (where st = 'on_time') on_time_invoices,
  count(*) filter (where st = 'late')    late_invoices,
  count(*) filter (where st = 'overdue') overdue_invoices,
  count(*) total_invoices
from (
  select c.contract_number, ${INV_STATUS} st
  ${INV_BASE('and c.contract_number::text = any($1::text[])')}
) q
group by contract_number
`,
  },
  {
    id: 'Q_INV_DIAS', engine: 'financeiro', db: 'postgres',
    title: 'Pior atraso das faturas por contrato (janela de 12 meses)',
    description:
      'FIN-01 (26/12/2026). Faturas com vencimento na janela móvel (12 meses fechados mais o mês corrente, até o dia da carga). Por contrato: o PIOR atraso (fatura paga: até o pagamento; em aberto: até a data da carga), o pior atraso só das em aberto, e quantas foram pagas antes e no dia do vencimento. A faixa é decidida no código (lateKeyOf, scripts/fin/financialJoin.mjs).',
    params: ['$1 = contract_numbers (text[])'],
    sql: finInvSql(FIN_REF_ACTIVE, "c.v_status <> 'Cancelado'"),
  },
  {
    id: 'Q_RENEG_AGG', engine: 'financeiro', db: 'postgres',
    title: 'Renegociações por contrato (janela de 12 meses)',
    description: 'FIN-01 (26/12/2026). Acordos de renegociação (financial_renegotiations) com data na janela móvel (12 meses fechados mais o mês corrente), um por acordo, ligados ao contrato pela fatura FAT de origem (financial_renegotiation_titles.type = 0), com os meses da data do acordo. Faixa (eventual pelo número, recorrente pela sequência de meses seguidos) em recurrence.ts/financialJoin.mjs.',
    params: ['$1 = contract_numbers (text[])'],
    sql: finRenegSql(FIN_REF_ACTIVE, "c.v_status <> 'Cancelado'"),
  },
  {
    id: 'Q_TRUST_AGG', engine: 'financeiro', db: 'postgres',
    title: 'Desbloqueios por confiança por contrato (janela de 12 meses)',
    description: 'FIN-01 (26/12/2026). Desbloqueios por confiança na janela móvel (12 meses fechados mais o mês corrente), uma vez por fatura (a do último bloqueio antes do desbloqueio). Bloqueio de conta já paga (P-1) não conta (trust_falhas).',
    params: ['$1 = contract_numbers (text[])'],
    sql: finTrustSql(FIN_REF_ACTIVE, "c.v_status <> 'Cancelado'"),
  },

  // ── Conexão — quedas de PPPoE (status da ONU, banco AutoISP) ─
  {
    id: 'Q_AUTOISP_ONU_STATUS', engine: 'conexao', db: 'autoisp',
    title: 'Quedas de PPPoE — mudanças de status da ONU (AutoISP)',
    description:
      'Mudanças de status da ONU (up / OK / warning / critical / power_fail / loss_signal) agregadas por contrato + status desde a data de corte. Para os quatro status negativos traz também os DIAS com o evento (Brasília; o AutoISP grava em UTC), base da régua de 90 dias das quedas de PPPoE (25/12/2026). Roda no banco AutoISP (DB_AUTOISP_*); o cruzamento com a base é feito no ETL por contract_id/client_id.',
    params: ['$1 = data inicial (FROM_DATE)'],
    sql: `
select c.contract_id::text contract_id, s.subsc_id::text client_id,
  osc.new_status, count(*) qty,
  case when osc.new_status in ('power_fail', 'loss_signal', 'critical', 'warning')
    then string_agg(distinct to_char(osc.new_status_timestamp - interval '3 hours', 'YYYY-MM-DD'), ' ')
  end dias
from contracts c
left join subscribers s on s.subsc_id = c.subscriber_id
join contracted_services cs on cs.contract_id = c.contract_id
join gpon_clients gc on gc.contracted_service_id = cs.id
join onu_status_changes osc on osc.gpon_client_id = gc.id
where osc.new_status_timestamp >= $1
group by c.contract_id, s.subsc_id, osc.new_status
`,
  },

  // ── Conexão — qualidade do enlace (AutoISP) ───────────────────
  // As três queries abaixo são PASSADAS ÚNICAS sobre a base inteira, sem filtro
  // por contrato. Não é descuido: medimos as duas formas contra o banco real e
  // filtrar por `contract_id = any($1)` obriga o planner a varrer contracts +
  // contracted_services a cada execução e sai ~5x MAIS CARO (11,8s para 2 mil
  // contratos contra 2,3s para os 84 mil). O casamento com a base é feito no
  // ETL, em memória, por contract_number.
  //
  // Também estão SEPARADAS de propósito. Juntar o óptico com a velocidade da
  // porta numa query só faz o Postgres destoastar o jsonb `ethernet` das 215
  // mil linhas de onu_statuses (a tabela tem 1,7 GB por causa dele) e a
  // consulta estoura 10 min. Separadas, o filtro `jsonb_typeof = 'array'` corta
  // para as ~87 mil que têm dado real e a mesma coisa sai em 1,5s.
  {
    id: 'Q_AUTOISP_ONU_HEALTH', engine: 'conexao', db: 'autoisp',
    title: 'Qualidade do enlace óptico — sinal, distância e temperatura (AutoISP)',
    description:
      'Foto ATUAL do enlace de cada contrato: potência óptica recebida (dBm), potência transmitida, status corrente da ONU, distância da fibra em metros e temperatura óptica. Uma linha por contrato. Passada única sobre onu_statuses + onu_infos (sem filtro por contrato — ver comentário acima).',
    params: [],
    sql: `
select cs.contract_id::text contract_id,
  os.calculated_rx_power, os.tx_power, os.calculated_status,
  oi.distance, oi.optical_temperature
from onu_statuses os
join gpon_clients gc on gc.id = os.gpon_client_id
join contracted_services cs on cs.id = gc.contracted_service_id
left join onu_infos oi on oi.gpon_client_id = gc.id
where cs.contract_id is not null
`,
  },

  {
    id: 'Q_AUTOISP_ONU_LAN', engine: 'conexao', db: 'autoisp',
    title: 'Velocidade negociada da porta LAN da ONU (AutoISP)',
    description:
      'Maior velocidade negociada (Mbps) entre as portas ethernet da ONU que estão com link ativo. Serve para achar o cliente de plano alto ligado numa porta de 100 ou 10 Mbps — que nunca vai ver a velocidade que assina. Lê o jsonb `ethernet` de onu_statuses, restrito às linhas em que ele é um array de verdade.',
    params: [],
    sql: `
select cs.contract_id::text contract_id,
  (select max(nullif(regexp_replace(p->>'negotiated_speed','[^0-9]','','g'),'')::int)
     from jsonb_array_elements(os.ethernet) p where p->>'link' = 'up') lan_mbps
from onu_statuses os
join gpon_clients gc on gc.id = os.gpon_client_id
join contracted_services cs on cs.id = gc.contracted_service_id
where cs.contract_id is not null and jsonb_typeof(os.ethernet) = 'array'
`,
  },

  {
    id: 'Q_AUTOISP_CPE', engine: 'conexao', db: 'autoisp',
    title: 'Equipamento do cliente — modelo e firmware via TR-069 (AutoISP)',
    description:
      'Modelo e firmware do CPE reportados por TR-069. O modelo é o que define a geração do Wi-Fi (ax / ac / n) — o ETL faz esse de-para. Usa só COLUNAS de acs_clients: a mesma informação existe no jsonb de acs_device_statuses, mas lê-lo custa mais de 10 min contra 2,3s aqui.',
    params: [],
    sql: `
select cs.contract_id::text contract_id,
  ac.router_model_name, ac.firmware_version
from acs_clients ac
join gpon_clients gc on gc.id = ac.gpon_client_id
join contracted_services cs on cs.id = gc.contracted_service_id
where cs.contract_id is not null
`,
  },

  // ── Conexão — Wi-Fi dentro da casa e saúde do CPE (TR-069, AutoISP) ─
  // O RSSI de cada aparelho do cliente mora no jsonb do TR-069, nas chaves
  // proprietárias da Int6: ...WLANConfiguration.<radio>.AssociatedDevice.<n>.
  // X_INT6_RSSI (rádio 1 = 2.4 GHz, 5 = 5 GHz). É a mesma fonte do relatório de
  // qualidade de Wi-Fi que a Int6 envia.
  //
  // Esta é a ÚNICA query do grupo que filtra por data — e o filtro é o que a
  // torna viável. `last_inform` é coluna normal, avaliada antes de destoastar o
  // jsonb (1,7 GB na tabela): com ela, 9s; sem ela, a consulta abre o jsonb das
  // 119 mil linhas. Como RSSI é foto do instante, leitura de três dias atrás não
  // valeria nada de qualquer forma.
  //
  // As tabelas prontas analytics_device_dailies / _rollup_stats teriam isto
  // agregado por dia (e o "tempo conectado" do relatório), mas nesta instância
  // estão VAZIAS e fora do grant — por isso o dado sai do jsonb.
  {
    id: 'Q_AUTOISP_WIFI', engine: 'conexao', db: 'autoisp',
    title: 'Wi-Fi na casa do cliente — RSSI, memória e temperatura do CPE (AutoISP)',
    description:
      'Uma linha por contrato: mediana do RSSI dos aparelhos conectados ao Wi-Fi (o agregador honesto — o pior aparelho mede quantos aparelhos a casa tem), pior aparelho, quantidade por banda, e memória/temperatura do roteador. Cobre ~20% dos contratos: depende do firmware do CPE, não do plano.',
    params: [],
    sql: `
select cs.contract_id::text contract_id,
  r.rssi_mediano, r.pior_rssi, r.devices_wifi, r.devices_24g, r.devices_5g,
  nullif(f.d->>'InternetGatewayDevice.DeviceInfo.X_INT6_MEMUSED_PERCENT','')::numeric cpe_mem_pct,
  nullif(f.d->>'InternetGatewayDevice.DeviceInfo.X_INT6_TEMPERATURE','')::numeric cpe_temp_c
from (
  select ads.device_id, ads.last_analytics_data_translated d
  from acs_device_statuses ads
  where ads.last_inform >= now() - interval '48 hours'
    and ads.last_analytics_data_translated is not null
) f
left join (
  select x.device_id,
    percentile_cont(0.5) within group (order by x.rssi) rssi_mediano,
    min(x.rssi) pior_rssi, count(*) devices_wifi,
    count(*) filter (where x.radio = '1') devices_24g,
    count(*) filter (where x.radio = '5') devices_5g
  from (
    select ads.device_id,
      substring(e.key from 'WLANConfiguration\\.(\\d+)\\.') radio,
      e.value::numeric rssi
    from acs_device_statuses ads,
      lateral jsonb_each_text(ads.last_analytics_data_translated) e
    where ads.last_inform >= now() - interval '48 hours'
      and ads.last_analytics_data_translated is not null
      and e.key like '%.AssociatedDevice.%.X_INT6_RSSI'
      and e.value ~ '^-[0-9]+$'
  ) x
  -- Fora de [-100, -10] é lixo de firmware, não aparelho colado no roteador.
  where x.rssi between -100 and -10
  group by x.device_id
) r on r.device_id = f.device_id
join acs_clients ac on ac.device_id = f.device_id
join gpon_clients gc on gc.id = ac.gpon_client_id
join contracted_services cs on cs.id = gc.contracted_service_id
where cs.contract_id is not null
  and (r.device_id is not null
       or f.d ? 'InternetGatewayDevice.DeviceInfo.X_INT6_MEMUSED_PERCENT'
       or f.d ? 'InternetGatewayDevice.DeviceInfo.X_INT6_TEMPERATURE')
`,
  },

  // ── Retiradas de equipamento — protocolos de retirada (motoboys) ─
  // Uma linha por PROTOCOLO. Cada relato (report) que casa com os filtros é uma
  // "visita"; o desfecho (retirado × não retirado) e o motoboy vêm do relato
  // MAIS RECENTE (order by beginning_date desc). is_cancelled cruza o contrato
  // com c.v_status para a comparação cancelado × ativo. Base-wide (não filtra à
  // amostra) — o ETL apenas rola isto em KPIs/gráficos, como as massivas.
  {
    id: 'Q_WD_PROT', engine: 'retiradas', db: 'postgres',
    title: 'Retiradas de equipamento por protocolo',
    description:
      'Protocolos de retirada de equipamento: desfecho (retirado × não retirado), nº de visitas, motoboy responsável e se o contrato está cancelado ou ativo. Um registro por protocolo, desfecho do relato mais recente.',
    params: [],
    sql: `
select protocol, contract_number, is_cancelled, retrieved, technician, visits, outcome_date
from (
  -- Janelas sobre os relatos JÁ deduplicados (count(distinct) em window não é
  -- suportado no PG). visits = nº de relatos do protocolo; rn=1 = mais recente.
  select d.*,
    count(*) over (partition by d.protocol) visits,
    row_number() over (partition by d.protocol order by d.beginning_date desc nulls last, d.report_id desc) rn
  from (
    select distinct
      ai.protocol,
      r.id report_id,
      c.contract_number,
      (c.v_status = 'Cancelado') is_cancelled,
      (r.description like '%foi retirado com sucesso%') retrieved,
      vu.name technician,
      r.beginning_date,
      date(r.final_date) outcome_date
    from assignment_incidents ai
    left join reports r on r.assignment_id = ai.assignment_id
    left join assignments a on a.id = ai.assignment_id
    left join incident_types it on it.id = ai.incident_type_id
    left join v_users vu on vu.id = r.created_by
    left join contract_service_tags cst on cst.id = ai.contract_service_tag_id
    left join contracts c on c.id = cst.contract_id
    where (r.description like '%Quando o equipamento NÃO foi retirado.%'
        or r.description like '%Quando o equipamento foi retirado com sucesso%')
      and r.title not like 'Relato offline - Atendimento Solicitação'
      and (vu.name is null or vu.name not like 'LOURDES BARBOSA RAICHEL')
      and it.id in (1064, 245, 1090, 1155, 1009)
      and r.description not like '% não visitado%'
      and date(r.final_date) >= '${FROM_DATE}'
  ) d
) q
where rn = 1
`,
  },

  // ── Cancelados (coorte) — queries GÊMEAS ativos × cancelados ────────
  // Rodam para os DOIS coortes; só o filtro de status muda via {{statusFilter}}
  // ('=' cancelados | '<>' ativos). Consumidas por scripts/queries/cohort.mjs
  // (buildCohort) — fonte única, editáveis pela tela como as demais.
  {
    id: 'Q_COH_ACTIVE_BASE', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — base de ATIVOS (amostra)',
    description: 'Identidade/plano/endereço de uma amostra aleatória de contratos ativos. $1 = tamanho da amostra.',
    params: ['$1 = sampleLimit'],
    sql: `
with base as (
  select id from contracts where v_status <> 'Cancelado' order by random() limit $1
)
select distinct on (c.id) ${COHORT_BASE_COLUMNS}
${COHORT_BASE_JOINS}
join base b on b.id = c.id
order by c.id, sp.selling_price desc nulls last
`,
  },
  {
    id: 'Q_ASOF_BASE', engine: 'mensal', db: 'postgres',
    title: 'Coorte mensal — contratos ATIVOS numa data passada',
    description:
      'Reconstrói a base ativa no fim de um mês. NÃO pode filtrar por v_status: quem estava ativo naquela data e cancelou depois consta como "Cancelado" hoje, e o filtro por status atual apagaria justamente a coorte que interessa. O recorte é temporal — nasceu até a data e ainda não tinha cancelado. Mantém os mesmos filtros de qualidade da coorte (v_stage instalado, tipo 19 fora). $1 = data de corte.',
    params: ['$1 = data de corte (fim do mês)'],
    sql: `
with base as (
  select c.id
  from contracts c
  where c.v_stage = 'Aprovado'
    and c.contract_type_id <> 19
    and c.created::date <= $1::date
    and (c.cancellation_date is null or c.cancellation_date::date > $1::date)
)
select distinct on (c.id) ${COHORT_BASE_COLUMNS}
${COHORT_BASE_JOINS}
join base b on b.id = c.id
order by c.id, sp.selling_price desc nulls last
`,
  },
  {
    id: 'Q_ASOF_CANCEL_MES', engine: 'mensal', db: 'postgres',
    title: 'Coorte mensal — cancelamentos de um mês, por contrato',
    description:
      'Contratos cancelados dentro da janela, com o código do último evento de cancelamento, MRR e tempo de casa. Chave é o contrato, não a pessoa: quem tem 3 contratos e cancela 1 precisa aparecer como 1 saída, e o agrupamento por cliente não enxerga isso.',
    params: ['$1 = início da janela', '$2 = fim da janela'],
    sql: `
with uec as (
  select ce.contract_id, cet.code,
         row_number() over (partition by ce.contract_id order by ce.created desc) rn
  from contract_events ce
  join contract_event_types cet on cet.id = ce.contract_event_type_id
  where cet.title ilike '%cancelamento%'
)
select distinct on (c.id)
  c.contract_number, c.cancellation_date, c.created created_contract,
  uec.code cancellation_code, c.cancellation_motive,
  sp.selling_price, ${COHORT_ADDRESS_COLUMNS}
from contracts c
left join contract_service_tags cst on cst.contract_id = c.id
left join service_products sp on sp.id = cst.service_product_id
left join people p on p.id = c.client_id
${COHORT_ADDRESS_JOIN}
left join uec on uec.contract_id = c.id and uec.rn = 1
where c.v_status = 'Cancelado'
  and c.v_stage = 'Aprovado'
  and c.contract_type_id <> 19
  and uec.code is distinct from 'OTR.CAN.006'
  and c.cancellation_date >= $1::date and c.cancellation_date < ($2::date + 1)
order by c.id, sp.selling_price desc nulls last
`,
  },
  {
    // Sem o filtro de v_stage, 41% da coorte (27.654 de 67.124 na janela de 2
    // anos) eram contratos que NUNCA foram instalados: endereço com pendência,
    // falta de contato, desistência e inviabilidade técnica. Eles entram como
    // "cancelamento" no ELLEVEN, mas nunca foram clientes — e distorciam tempo
    // de casa, ticket e qualquer perfil montado sobre a coorte.
    id: 'Q_COH_CANCELLED_BASE', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — base de CANCELADOS (janela)',
    description:
      'Contratos cancelados na janela, restrita a CANCELAMENTO DE CLIENTE DE VERDADE (regra de 22/12/2026): v_stage = Aprovado (chegou a ser instalado); telefonia ENTRA (segment = telefonia para Contrato Telefonia, tipo 19 — conta no total, mas o lift a deixa de fora, porque a base ativa só tem logins de internet); sem contrato duplicado (último evento OTR.CAN.006); sem venda de operação (FNC.CAN.020, a mesma regra da coorte mensal, CODIGOS_NAO_CHURN); sem rádio confirmado nas cidades da operação vendida (Triunfo, Nova Santa Rita, Brochier, Maratá): antena na alocação de patrimônio mais recente. Traz o código do último evento, classificação AUTORITATIVA do motivo. Cidade/Bairro pelo endereço do contrato (people_addresses), com o cadastro como reserva: o endereço da conexão some no cancelamento. Data = cancellation_date (não a do lançamento do evento). $1 = from, $2 = to (datas).',
    params: ['$1 = from', '$2 = to'],
    sql: `
with ultimo_evento_cancelamento as (
  select ce.contract_id, cet.code,
         row_number() over (partition by ce.contract_id order by ce.created desc) rn
  from contract_events ce
  join contract_event_types cet on cet.id = ce.contract_event_type_id
  where cet.title ilike '%cancelamento%'
),
-- Rádio confirmado pelo equipamento: antena (nome começa com ANTENA, ou AIR GRID,
-- AIRGRID, NANO LOCO, POWERBEAM — não usar '%ANTENA%', que pega ONU "4 ANTENAS")
-- sem ONU nem conversor de mídia, ou com a antena na alocação mais recente.
radio_confirmado as (
  select cst.contract_id
  from patrimony_packing_list_items plis
  join patrimony_packing_lists ppl on ppl.id = plis.patrimony_packing_list_id
  join assignments a               on a.id = ppl.assignment_id
  join assignment_incidents ai     on ai.assignment_id = a.id
  join contract_service_tags cst   on cst.id = ai.contract_service_tag_id
  join patrimonies pat             on pat.id = plis.patrimony_id
  join contracts cr                on cr.id = cst.contract_id
  where cr.v_status = 'Cancelado'
    and cr.cancellation_date >= $1::date and cr.cancellation_date < ($2::date + 1)
  group by cst.contract_id
  having max(a.id) filter (where pat.title ilike 'ANTENA%'
                              or pat.title ilike any (array['%AIR GRID%', '%AIRGRID%', '%NANO%LOCO%', '%POWERBEAM%']))
         > coalesce(max(a.id) filter (where pat.title ilike any (array['%ONU%', '%CONVERSOR%M_DIA%'])), 0)
)
select distinct on (c.id) ${COHORT_BASE_COLUMNS}, uec.code cancellation_code,
  case when c.contract_type_id = 19 then 'telefonia' else 'fibra' end segment
${COHORT_BASE_JOINS}
left join ultimo_evento_cancelamento uec on uec.contract_id = c.id and uec.rn = 1
left join radio_confirmado rc on rc.contract_id = c.id
where c.v_status = 'Cancelado'
  and c.v_stage = 'Aprovado'
  and (uec.code is null or uec.code not in ('OTR.CAN.006', 'FNC.CAN.020'))
  and not (rc.contract_id is not null
           and lower(btrim(case when pa.id is not null then pa.city else p.city end))
               in ('triunfo', 'nova santa rita', 'brochier', 'maratá'))
  and c.cancellation_date >= $1::date and c.cancellation_date < ($2::date + 1)
order by c.id, sp.selling_price desc nulls last
`,
  },
  {
    id: 'Q_COH_INV', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — faturas (on_time/late/overdue) por contrato',
    description: 'Estados das faturas por contrato. $1 = contract_numbers, $2 = from, $3 = to. {{statusFilter}} = filtro de v_status (ou `true` na coorte mensal).',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: `
select contract_number,
  count(*) filter (where st = 'on_time') on_time_invoices,
  count(*) filter (where st = 'late')    late_invoices,
  count(*) filter (where st = 'overdue') overdue_invoices,
  count(*) total_invoices
from (
  select c.contract_number,
    case
      when frt2.client_paid_date is null and frt.expiration_date < now() then 'overdue'
      when frt2.client_paid_date is null then 'open'
      when frt2.client_paid_date > frt.expiration_date then 'late'
      else 'on_time'
    end st
  from contracts c
  join financial_receivable_titles frt on frt.contract_id = c.id
  left join financial_receipt_titles frt2 on frt2.financial_receivable_title_id = frt.id
  left join financers_natures fn on fn.id = frt2.financer_nature_id
  where {{statusFilter}}
    and frt.title like '%FAT%' and frt.deleted = 'False' and frt.renegotiated = 'False'
    and frt.bill_title_id is null
    and (fn.title is null or fn.title <> 'DF - TARIFA BAIXA DE TÍTULO')
    and date(frt.issue_date) >= $2::date and date(frt.issue_date) < ($3::date + 1)
    and c.contract_number::text = any($1::text[])
) q
group by contract_number`,
  },
  {
    id: 'Q_COH_INV_DIAS', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — pior atraso das faturas (janela de 12 meses)',
    description: 'Gêmea de Q_INV_DIAS: 12 meses fechados mais o mês do cancelamento, até o dia do cancelamento (limitado ao corte $3). $1 = contract_numbers, $2 = from (não usado), $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: finInvSql(FIN_REF_COHORT, '{{statusFilter}} and $2::date is not null'),
  },
  {
    id: 'Q_COH_RENEG', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — renegociações (janela de 12 meses)',
    description: 'Gêmea de Q_RENEG_AGG: 12 meses fechados mais o mês do cancelamento, até o dia do cancelamento (limitado ao corte $3). $1 = contract_numbers, $2 = from (não usado), $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: finRenegSql(FIN_REF_COHORT, '{{statusFilter}} and $2::date is not null'),
  },
  {
    id: 'Q_COH_TRUST', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — desbloqueios por confiança (janela de 12 meses)',
    description: 'Gêmea de Q_TRUST_AGG: 12 meses fechados mais o mês do cancelamento, até o dia do cancelamento (limitado ao corte $3). $1 = contract_numbers, $2 = from (não usado), $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: finTrustSql(FIN_REF_COHORT, '{{statusFilter}} and $2::date is not null'),
  },
  {
    id: 'Q_COH_EQUIP', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — modelos de equipamento por contrato',
    description: 'Modelos alocados (patrimonies). Sem janela (alocação). $1 = contract_numbers.',
    params: ['$1 = contract_numbers'],
    sql: `
select c.contract_number, array_remove(array_agg(distinct p.title), null) models
from patrimony_packing_list_items plis
left join patrimony_packing_lists ppl on ppl.id = plis.patrimony_packing_list_id
left join assignments a on a.id = ppl.assignment_id
left join assignment_incidents ai on ai.assignment_id = a.id
left join contract_service_tags cst on cst.id = ai.contract_service_tag_id
left join contracts c on c.id = cst.contract_id
left join patrimonies p on p.id = plis.patrimony_id
where {{statusFilter}} and p.title is not null
  and c.contract_number::text = any($1::text[])
group by c.contract_number`,
  },
  {
    id: 'Q_COH_FIELD_PROT', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — protocolos/SLA de manutenção por contrato',
    description: 'Protocolos, atraso de SLA e SLA médio (manutenção). $1 = contract_numbers, $2 = from, $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: `
select contract_number,
  count(*) protocol_count,
  count(*) filter (where late) sla_late_count,
  round(avg(sla_days) filter (where sla_days is not null)::numeric, 2) avg_sla_days
from (
  select a.id pid, c.contract_number,
    (max(a.conclusion_date) > max(ai.responsible_final_date))
      or (max(a.conclusion_date) is null and max(ai.responsible_final_date) < now()) late,
    case when max(a.conclusion_date) is not null
      then extract(epoch from (max(a.conclusion_date) - max(a.created))) / 86400.0 end sla_days
  from assignment_incidents ai
  left join assignments a on a.id = ai.assignment_id
  left join incident_types it on it.id = ai.incident_type_id
  left join contract_service_tags cst on cst.id = ai.contract_service_tag_id
  left join contracts c on c.id = cst.contract_id
  left join catalog_services cs on cs.id = ai.catalog_service_id
  left join teams tm on tm.id = a.team_id
  where ${FIELD_SCOPE}
    and ${cohWindow('a.created')} and {{statusFilter}}
    and c.contract_number::text = any($1::text[])
  group by a.id, c.contract_number
) q
group by contract_number`,
  },
  {
    id: 'Q_COH_FIELD_SCHED', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — agendamentos/técnicos de manutenção por contrato',
    description: 'Nº de agendamentos e técnicos (manutenção). $1 = contract_numbers, $2 = from, $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: schedVisitsSql(`
from assignment_incidents ai
left join assignments a on a.id = ai.assignment_id
left join incident_types it on it.id = ai.incident_type_id
left join contract_service_tags cst on cst.id = ai.contract_service_tag_id
left join contracts c on c.id = cst.contract_id
left join catalog_services cs on cs.id = ai.catalog_service_id
  left join teams tm on tm.id = a.team_id
left join service_desk_slots sds on sds.pre_reserved_assignment_id = a.id
left join people p2 on p2.id = sds.resource_id
where ${FIELD_SCOPE}
  and ${cohWindow('a.created')} and {{statusFilter}}
  and c.contract_number::text = any($1::text[])
`),
  },
  {
    id: 'Q_COH_FIELD_IMPROD', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — improdutivas de manutenção por contrato',
    description: 'Visitas improdutivas por código de motivo (manutenção, inclusive protocolo cancelado; 1 por visita e código). $1 = contract_numbers, $2 = from, $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: `
select c.contract_number, ${IMPROD_CODE_SQL} codigo, ${IMPROD_COUNT_SQL} n
from assignment_incidents ai
left join assignments a on a.id = ai.assignment_id
left join incident_types it on it.id = ai.incident_type_id
left join contract_service_tags cst on cst.id = ai.contract_service_tag_id
left join contracts c on c.id = cst.contract_id
left join catalog_services cs on cs.id = ai.catalog_service_id
left join teams tm on tm.id = a.team_id
join reports r on r.assignment_id = a.id
where ${FIELD_SCOPE_ALL_STATUS}
  and ${cohWindow('a.created')} and {{statusFilter}}
  and ${IMPROD_CODE_SQL} is not null
  and c.contract_number::text = any($1::text[])
group by 1, 2`,
  },
  {
    id: 'Q_COH_FIELD_PREVENT', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — preventivos executados por contrato',
    description: 'Mesma regra do Q_FIELD_PREVENT na janela da coorte. $1 = contract_numbers, $2 = from, $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: fieldPreventSql(cohWindow('a.conclusion_date'), '{{statusFilter}}'),
  },
  {
    id: 'Q_COH_FIELD_CLIENT_REQ', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — agendamento a pedido do cliente (M7) por contrato',
    description: 'Mesma regra do Q_FIELD_CLIENT_REQ na janela da coorte. $1 = contract_numbers, $2 = from, $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: clientRequestSql(`from assignment_incidents ai
left join assignments a on a.id = ai.assignment_id
left join incident_types it on it.id = ai.incident_type_id
left join contract_service_tags cst on cst.id = ai.contract_service_tag_id
left join contracts c on c.id = cst.contract_id
left join catalog_services cs on cs.id = ai.catalog_service_id
left join teams tm on tm.id = a.team_id
where ${FIELD_SCOPE}
  and ${cohWindow('a.created')} and {{statusFilter}}
  and c.contract_number::text = any($1::text[])`),
  },
  {
    id: 'Q_COH_FIELD_REASONS', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — motivos de manutenção por contrato',
    description: 'Categorias (1-4) distintas por contrato. $1 = contract_numbers, $2 = from, $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: `
select contract_number, array_remove(array_agg(distinct cat), null) reasons
from (
  select c.contract_number, unnest(array[ssc1.title, ssc2.title, ssc3.title, ssc4.title]) cat
  from assignment_incidents ai
  left join assignments a on a.id = ai.assignment_id
  left join incident_types it on it.id = ai.incident_type_id
  left join contract_service_tags cst on cst.id = ai.contract_service_tag_id
  left join contracts c on c.id = cst.contract_id
  left join catalog_services cs on cs.id = ai.catalog_service_id
  left join teams tm on tm.id = a.team_id
  left join solicitation_category_matrices scm on scm.id = ai.solicitation_category_matrix_id
  left join solicitation_service_categories ssc1 on ssc1.id = scm.service_category_id_1
  left join solicitation_service_categories ssc2 on ssc2.id = scm.service_category_id_2
  left join solicitation_service_categories ssc3 on ssc3.id = scm.service_category_id_3
  left join solicitation_service_categories ssc4 on ssc4.id = scm.service_category_id_4
  where ${FIELD_SCOPE}
    and ${cohWindow('a.created')} and {{statusFilter}}
    and c.contract_number::text = any($1::text[])
) q
where cat is not null and cat <> ''
group by contract_number`,
  },
  {
    id: 'Q_COH_INST_PROT', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — protocolos/SLA de instalação por contrato',
    description: 'Protocolos, SLA e venda→agenda (instalação ATV). $1 = contract_numbers, $2 = from, $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: `
select contract_number,
  count(*) protocol_count,
  count(*) filter (where late and not chuva) sla_late_count,
  round(avg(sla_days) filter (where sla_days is not null)::numeric, 2) avg_sla_days,
  round(avg(s2a_days) filter (where s2a_days is not null)::numeric, 2) sale_to_schedule_days
from (
  select a.id pid, c.contract_number,
    -- M12: o prazo é medido até a 1ª alocação do patrimônio (sem alocação, o encerramento)
    (coalesce(${INST_ALLOC_SQL('a.id')}, max(a.conclusion_date)) > max(ai.responsible_final_date))
      or (coalesce(${INST_ALLOC_SQL('a.id')}, max(a.conclusion_date)) is null and max(ai.responsible_final_date) < now()) late,
    -- Chuva (PMO, 27/12/2026): protocolo com improdutiva por chuva não conta como atrasado
    ${INST_RAIN_SQL} chuva,
    case when max(a.conclusion_date) is not null
      then extract(epoch from (max(a.conclusion_date) - max(a.created))) / 86400.0 end sla_days,
    case when min(sds.begin_date) is not null
      then extract(epoch from (min(sds.begin_date) - max(c.created))) / 86400.0 end s2a_days
  from assignment_incidents ai
  left join assignments a on a.id = ai.assignment_id
  left join incident_types it on it.id = ai.incident_type_id
  left join contract_service_tags cst on cst.id = ai.contract_service_tag_id
  left join contracts c on c.id = cst.contract_id
  left join service_desk_slots sds on sds.pre_reserved_assignment_id = a.id
  where it.active is true and ${INST_TYPE_SCOPE}
    and ai.incident_status_id is distinct from ${INCIDENT_STATUS_CANCELLED}
    and ${cohWindow('a.created')} and {{statusFilter}}
    and c.contract_number::text = any($1::text[])
  group by a.id, c.contract_number
) q
group by contract_number`,
  },
  {
    id: 'Q_COH_INST_SCHED', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — agendamentos/técnicos de instalação por contrato',
    description: 'Nº de agendamentos e técnicos (instalação ATV). $1 = contract_numbers, $2 = from, $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: schedVisitsSql(`
from assignment_incidents ai
left join assignments a on a.id = ai.assignment_id
left join incident_types it on it.id = ai.incident_type_id
left join contract_service_tags cst on cst.id = ai.contract_service_tag_id
left join contracts c on c.id = cst.contract_id
left join service_desk_slots sds on sds.pre_reserved_assignment_id = a.id
left join people p2 on p2.id = sds.resource_id
where it.active is true and ${INST_TYPE_SCOPE}
  and ai.incident_status_id is distinct from ${INCIDENT_STATUS_CANCELLED}
  and ${cohWindow('a.created')} and {{statusFilter}}
  and c.contract_number::text = any($1::text[])
`),
  },
  {
    id: 'Q_COH_INST_REAG', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — reagendamentos sem improdutiva (instalação)',
    description: 'Mesma regra do Q_INST_REAG na janela da coorte. $1 = contract_numbers, $2 = from, $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: reagSql(`${FIELD_FROM} ${REAG_LATERAL}
where it.active is true and ${INST_TYPE_SCOPE}
  and ai.incident_status_id is distinct from ${INCIDENT_STATUS_CANCELLED}
  and ${cohWindow('a.created')} and {{statusFilter}}
  and c.contract_number::text = any($1::text[])`),
  },
  {
    id: 'Q_COH_FIELD_REAG', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — reagendamentos sem improdutiva (manutenção)',
    description: 'Mesma regra do Q_FIELD_REAG na janela da coorte. $1 = contract_numbers, $2 = from, $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: reagSql(`${FIELD_FROM} ${FIELD_TEAM_JOIN} ${REAG_LATERAL}
where ${FIELD_SCOPE}
  and ${cohWindow('a.created')} and {{statusFilter}}
  and c.contract_number::text = any($1::text[])`),
  },
  {
    id: 'Q_COH_INST_IMPROD', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — improdutivas de instalação por contrato',
    description: 'Visitas improdutivas por código de motivo (instalação ATV, inclusive protocolo cancelado; 1 por visita e código). $1 = contract_numbers, $2 = from, $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: `
select c.contract_number, ${IMPROD_CODE_SQL} codigo, ${IMPROD_COUNT_SQL} n
from assignment_incidents ai
left join assignments a on a.id = ai.assignment_id
left join incident_types it on it.id = ai.incident_type_id
left join contract_service_tags cst on cst.id = ai.contract_service_tag_id
left join contracts c on c.id = cst.contract_id
join reports r on r.assignment_id = a.id
where it.active is true and ${INST_TYPE_SCOPE}
  and ${cohWindow('a.created')} and {{statusFilter}}
  and ${IMPROD_CODE_SQL} is not null
  and c.contract_number::text = any($1::text[])
group by 1, 2`,
  },
  {
    id: 'Q_COH_INST_JOURNEY', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — jornada da 1ª instalação por contrato (M8/M12)',
    description: 'Mesma regra do Q_INST_JOURNEY na janela da coorte: a 1ª instalação entra se foi aberta em [from, to]; agendamento e alocação só contam até `to` (sem vazamento). $1 = contract_numbers, $2 = from, $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: installJourneySql({
      scope: 'c.contract_number::text = any($1::text[]) and {{statusFilter}}',
      window: cohWindow('p.aberto', 'least(coalesce(p.cancelamento::date, $3::date), $3::date)'),
      upTo: ' and {{col}} < ($3::date + 1)',
    }),
  },
  {
    id: 'Q_COH_REL_PROT', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — protocolos de relacionamento por contrato',
    description: 'Protocolos, recorrência, excedente de SLA e ameaças de cancelamento. $1 = contract_numbers, $2 = from, $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: `
select contract_number,
  count(*) protocol_count,
  round(avg(rec_days)::numeric, 1) recurrence_days,
  round(avg(overage_h)::numeric, 2) avg_overage_hours,
  count(*) filter (where is_threat) cancel_threats
from (
  select a.id pid, c.contract_number,
    extract(epoch from (max(a.created) - max(c.created))) / 86400.0 rec_days,
    greatest(0, extract(epoch from (max(a.conclusion_date) - max(ai.responsible_final_date))) / 3600.0) overage_h,
    bool_or(it.id in ${CANCEL_IDS}) is_threat
  from assignment_incidents ai
  left join assignments a on a.id = ai.assignment_id
  left join incident_types it on it.id = ai.incident_type_id
  left join contract_service_tags cst on cst.id = ai.contract_service_tag_id
  left join contracts c on c.id = cst.contract_id
  where it.active is true and not (it.code like 'ATV%' or it.code like 'MNT%')
    and ${cohWindow('a.created')} and {{statusFilter}}
    ${REL_NOT_SUP}
    and c.contract_number::text = any($1::text[])
  group by a.id, c.contract_number
) q
group by contract_number`,
  },
  {
    id: 'Q_COH_SUP', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — acionamentos remotos (Suporte + COR) por contrato',
    description: 'Mesma regra do módulo Suporte, na janela da coorte (12 meses fechados + o mês do cancelamento). $1 = contract_numbers, $2 = from, $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: SUP_SQL(
      winStart(COH_REF),
      `\n    and a.created < ${winEnd(COH_REF)} and $2::date is not null`,
      '{{statusFilter}}',
    ),
  },
  {
    id: 'Q_COH_REL_DIM', engine: 'cancelados', db: 'postgres',
    title: 'Coorte — tipos de protocolo/atendentes por contrato',
    description: 'Tipos de protocolo e atendentes distintos por contrato (relacionamento). $1 = contract_numbers, $2 = from, $3 = to.',
    params: ['$1 = contract_numbers', '$2 = from', '$3 = to'],
    sql: `
select c.contract_number,
  array_remove(array_agg(distinct it.title), null) protocol_types,
  array_remove(array_agg(distinct p2.name), null) attendant_names
from assignment_incidents ai
left join assignments a on a.id = ai.assignment_id
left join incident_types it on it.id = ai.incident_type_id
left join people p2 on p2.id = a.responsible_id
left join contract_service_tags cst on cst.id = ai.contract_service_tag_id
left join contracts c on c.id = cst.contract_id
where it.active is true and not (it.code like 'ATV%' or it.code like 'MNT%')
  and ${cohWindow('a.created')} and {{statusFilter}}
  ${REL_NOT_SUP}
  and c.contract_number::text = any($1::text[])
group by c.contract_number`,
  },
]

// Rótulos amigáveis dos grupos (ordem de exibição no catálogo).
export const ENGINE_LABELS = {
  base: 'Base / Totais',
  comercial: 'Comercial',
  conexao: 'Conexão (equipamentos)',
  field: 'Manutenção (Field)',
  instalacao: 'Instalação',
  relacionamento: 'Relacionamento',
  suporte: 'Suporte',
  rede: 'Rede / Massivas',
  financeiro: 'Financeiro',
  retiradas: 'Retiradas de Equipamento',
  cancelados: 'Cancelados (coorte ativos × cancelados)',
  mensal: 'Coorte mensal (fim de mês, por contrato)',
}

const BY_ID = new Map(QUERIES.map((q) => [q.id, q]))

export function getQueryDef(id) {
  return BY_ID.get(id) || null
}

export function listQueries() {
  return QUERIES.map((q) => ({ ...q }))
}

// Resolve o(s) token(s) dinâmico(s) de um SQL conforme o contexto de execução.
// Hoje só existe {{sampleClause}} (usado na Q_SAMPLE): em base completa não
// adiciona nada; em amostra adiciona `order by random()` + `limit $1`.
export function renderTemplate(sql, { full = false, cancelled = false } = {}) {
  const sampleClause = full ? '' : 'order by random()\nlimit $1'
  // {{statusFilter}} — usado pelas queries GÊMEAS da coorte (engine 'cancelados')
  // e pela coorte mensal. Três modos:
  //   cancelled: true   → só cancelados
  //   cancelled: false  → só ativos (default; o ETL principal não usa estas queries)
  //   cancelled: 'all'  → SEM filtro de status
  //
  // O terceiro modo existe porque a coorte MENSAL é retroativa: ela pergunta
  // "quem estava ativo em 31/05?", e metade dessa coorte já cancelou desde
  // então. Filtrar pelo v_status de HOJE apagaria justamente quem saiu — que é
  // o desfecho que a medição quer observar. O recorte ali é por data, na base.
  const statusFilter =
    cancelled === 'all' ? 'true'
      : cancelled ? `c.v_status = 'Cancelado'`
        : `c.v_status <> 'Cancelado'`
  return sql
    .replace(/\{\{sampleClause\}\}/g, sampleClause)
    .replace(/\{\{statusFilter\}\}/g, statusFilter)
}

// SQL default já renderizado para o contexto dado (sem overrides).
export function getDefaultSql(id, ctx = {}) {
  const def = BY_ID.get(id)
  if (!def) throw new Error(`Query desconhecida: ${id}`)
  return renderTemplate(def.sql, ctx)
}
