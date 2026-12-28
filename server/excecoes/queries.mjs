// ─────────────────────────────────────────────────────────────────────────
// Consultas do Painel de Exceções (Voalle, somente leitura). O escopo de
// Manutenção e Instalação é o MESMO do Health Score (registry.mjs), com duas
// diferenças: protocolo cancelado conta, e contrato cancelado depois não tira
// a falha do mês em que ela aconteceu.
//
// $1 = início (inclusive) · $2 = fim (exclusive), pela data do fato.
// ─────────────────────────────────────────────────────────────────────────
import {
  FIELD_FROM, FIELD_TEAM_JOIN, FIELD_SCOPE_ALL_STATUS, INST_TYPE_SCOPE, IMPROD_CODE_SQL, clientRequestSql,
} from '../../scripts/queries/registry.mjs'

const ESCOPO = {
  field: FIELD_SCOPE_ALL_STATUS,
  installation: `it.active is true and ${INST_TYPE_SCOPE}`,
}

const DETALHE_JOIN = `
left join people p on p.id = c.client_id
left join people_addresses pa on pa.id = c.people_address_id
`
const DETALHE_COLUNAS = `
  a.id assignment_id, ai.protocol::text protocolo, c.contract_number::text contrato,
  p.name cliente, coalesce(pa.city, p.city) cidade, tm.title equipe, p.insignia_id,
  exists (select 1 from contracts k where k.client_id = c.client_id and k.v_status <> 'Cancelado' and k.contract_type_id = 19) tem_telefonia,
  exists (select 1 from contracts k where k.client_id = c.client_id and k.v_status <> 'Cancelado' and k.contract_type_id is distinct from 19) tem_internet
`
// A equipe serve ao escopo da Manutenção e à coluna da tela nas duas áreas.
const FROM = `${FIELD_FROM} ${FIELD_TEAM_JOIN} ${DETALHE_JOIN}`

export const sqlImprodutivas = (modulo) => `
select distinct ${DETALHE_COLUNAS},
  to_char(r.beginning_date, 'YYYY-MM-DD') data_fato, ${IMPROD_CODE_SQL} codigo
${FROM}
join reports r on r.assignment_id = a.id
where ${ESCOPO[modulo]}
  and r.beginning_date >= $1::date and r.beginning_date < $2::date
  and ${IMPROD_CODE_SQL} is not null
`

// Reaproveita as CTEs do M7 (checklist e máscara do relato) até a lista de
// protocolos marcados "a pedido do cliente".
export function sqlPedidoMesmoDia() {
  const completo = clientRequestSql(`${FIELD_FROM} ${FIELD_TEAM_JOIN}
  where ${FIELD_SCOPE_ALL_STATUS} and a.created >= $1::date and a.created < $2::date`)
  const corte = completo.indexOf('slot as materialized')
  if (corte < 0) throw new Error('Estrutura da consulta do M7 mudou: revisar a regra EXC01.')
  return `${completo.slice(0, corte).replace(/,\s*$/, '')}
select distinct ${DETALHE_COLUNAS},
  to_char(a.created, 'YYYY-MM-DD') data_fato,
  to_char(a.created, 'DD/MM/YYYY HH24:MI') aberto_em,
  to_char(s.inicio, 'DD/MM/YYYY HH24:MI') agendado_para
from pedido pd
join assignments a on a.id = pd.assignment_id
join assignment_incidents ai on ai.assignment_id = a.id
left join incident_types it on it.id = ai.incident_type_id
left join contract_service_tags cst on cst.id = ai.contract_service_tag_id
left join contracts c on c.id = cst.contract_id
left join teams tm on tm.id = a.team_id
${DETALHE_JOIN}
cross join lateral (
  select min(sds.begin_date) inicio from service_desk_slots sds where sds.pre_reserved_assignment_id = a.id
) s
where s.inicio::date = a.created::date
`
}

/** Protocolos do módulo abertos ou com relato no período: base da taxa. */
export const sqlBase = (modulo) => `
select count(distinct a.id)::int n
${FIELD_FROM} ${FIELD_TEAM_JOIN}
where ${ESCOPO[modulo]}
  and a.created < $2::date
  and (a.created >= $1::date or exists (
    select 1 from reports r where r.assignment_id = a.id
      and r.beginning_date >= $1::date and r.beginning_date < $2::date))
`
