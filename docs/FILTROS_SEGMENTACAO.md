# Filtros de segmentação, Telefonia, Sebratel Empresas e rádio

Como a base é recortada por Faturamento, Empresa, Segmento e Tipo de Pessoa,
quem entra nela (Telefonia e Sebratel Empresas sem conexão de internet) e como
o rádio da operação vendida fica de fora.

Os filtros não mudam a nota de nenhum contrato. Eles só escolhem quais
contratos entram na conta.

## Os quatro filtros

Os quatro ficam na barra de filtros, ao lado de Contrato, Nome do cliente e
Cidade. O padrão de todos é "Todos".

| Filtro | Opções | Regra | Avaliado por |
|---|---|---|---|
| **Faturamento** | Faturado, Não faturado | Não faturado = tipo de contrato `Sebratel - Cortesia` ou `Sebratel - Contrato de Adequação de Condomínio`. Faturado = todos os demais. | contrato |
| **Empresa** | Sebratel, Sebratel Empresas | Sebratel Empresas = cliente com insígnia 1, 4, 5 ou 6. Sebratel = todos os demais, mesmo com contrato do tipo `Sebratel - Contrato Corporativo`. | cliente |
| **Segmento** | Fibra, Telefonia, Ambos | Fibra = tem internet e não tem telefonia. Telefonia = só tem telefonia. Ambos = tem internet e telefonia. | cliente, pelos contratos não cancelados |
| **Pessoa** | Pessoa Física (PF), Pessoa Jurídica (PJ) | PF = documento do titular com até 11 dígitos (CPF). PJ = de 12 a 14 dígitos (CNPJ). | titular |

- **Telefonia** é o contrato do tipo `Sebratel - Contrato Telefonia` (id 19).
- **Internet** é o contrato que tem conexão (login em `authentication_contracts`).
- **Segmento nos cancelados:** se o cliente ainda tem contrato não cancelado,
  vale a classificação dele; se não tem, vale o tipo do contrato cancelado
  (Fibra ou Telefonia).
- **Contrato sem classificação** aparece só em "Todos": sem documento (ou com
  documento fora do padrão) no filtro Pessoa; cliente sem internet e sem
  telefonia (por exemplo, Sebratel Empresas só com serviço sem conexão) no
  filtro Segmento.

## Onde valem

| Tela | Como filtra |
|---|---|
| Dashboard executivo e os sete módulos | no servidor, antes de pontuar |
| Contratos críticos (Piores Health Scores) | no servidor |
| IA — Previsão de cancelamento e página de IA | no servidor, ativos e cancelados |
| Cancelados — Pontuação IA (sugestão de pontos) | no servidor, sobre os cancelados do período |
| Cancelados — lista | no servidor |
| Retiradas de equipamento | no servidor; o "% com retirada" passa a usar os cancelados do recorte |

O que **não** segue os filtros:

- **Assertividade** (coorte mensal): é calculada sobre a base inteira, fora da
  tela. A tela avisa quando há filtro ativo.
- **Gráficos mensais** do Dashboard e do Financeiro: vêm da série da base
  inteira e ficam vazios quando há filtro.
- **Planos de Ação**: usam a própria seleção de contratos.

No Dashboard, módulo sem nenhum contrato no recorte (por exemplo, Financeiro
com "Não faturado", que não tem fatura) aparece como "Nenhum contrato deste
módulo no filtro" e fica fora da média do Health Score global.

## Quem entra na base

A base de contratos ativos (`BASE_SOURCE`, em
[`scripts/queries/registry.mjs`](../scripts/queries/registry.mjs)) tem duas
origens:

1. **Conexões de internet** (`authentication_contracts`), como sempre foi.
2. **Contratos aprovados sem conexão** que são de **Telefonia** ou de um
   cliente da **Sebratel Empresas**. Um registro por contrato: o serviço de
   maior preço e o endereço do contrato (com o do cadastro como reserva).

Contrato só de telefonia entra nos módulos que têm dado para ele (Comercial,
Financeiro, Relacionamento, Instalação, Manutenção). Conexão e Rede dependem
da conexão de internet, então ele não aparece nelas.

### Telefonia nos módulos

- **Instalação:** os protocolos de telefonia (`ATV.CLN.TEC.011`, `013` e `024`,
  lista `INST_PHONE_CODES`) contam. Protocolo do tipo corporativo continua
  contando só se foi agendado no campo (`service_desk_slots`).
- **Cancelados:** a telefonia entra no total e no lift da Pontuação IA, e no
  histórico de score.
- **Retiradas:** a telefonia entra nos indicadores de retirada × cancelados.

## Rádio

A operação de rádio de Triunfo, Nova Santa Rita, Brochier e Maratá
(`RADIO_CITIES`) foi vendida. Nessas cidades há também clientes de fibra, por
isso a cidade sozinha não basta: o rádio é identificado **pelo equipamento**.

Um contrato dessas cidades é rádio quando a alocação mais recente de antena é
posterior à última alocação de equipamento de fibra, ou quando não há
equipamento de fibra:

| Equipamento | Como é reconhecido pelo nome do patrimônio |
|---|---|
| Antena (rádio) | começa com `ANTENA`, ou contém `AIR GRID`, `AIRGRID`, `NANO…LOCO` ou `POWERBEAM` |
| Fibra | contém `ONU`, ou é conversor de mídia (`CONVERSOR … MÍDIA`) |

- O conversor de mídia conta como fibra porque há enlace corporativo de fibra
  sem ONU, em que a antena antiga continua alocada no contrato.
- Não se usa `%ANTENA%`, porque pegaria ONU com "4 ANTENAS" no nome.

O rádio sai da base ativa (`BASE_FROM`), das retiradas (`Q_RADIO_CONTRACTS`) e
da coorte de cancelados (`Q_COH_CANCELLED_BASE`). Nas demais cidades a regra
ainda não se aplica: `[A DEFINIR]`.

## Como funciona no código

| Parte | Onde |
|---|---|
| Regras, opções e funções de filtro (fonte única, servidor e telas) | [`src/utils/segmentation.ts`](../src/utils/segmentation.ts) |
| Segmento por cliente | `Q_PERSON_SEGMENT`, em `registry.mjs` |
| Contratos de rádio | `RADIO_CONTRACT_IDS` e `Q_RADIO_CONTRACTS`, em `registry.mjs` |
| Atributos gravados no snapshot | `scripts/fetch-clients.mjs` e `scripts/queries/cohort.mjs` |
| Filtro no servidor | `server/engines.mjs` e `server/index.mjs` |
| Barra de filtros | `SegmentationSelects`, em `src/components/ui/ContractFilters.tsx` |
| Testes | `server/segmentation.test.mjs` |

Cada contrato do snapshot (ativos, cancelados e protocolos de retirada) leva
quatro campos: `notBilled`, `corp`, `clientSegment` e `personType`. As rotas
recebem os filtros como `billing`, `company`, `segment` e `person` (valores
`faturado`/`nao_faturado`, `sebratel`/`empresas`, `fibra`/`telefonia`/`ambos`,
`pf`/`pj`); valor desconhecido é ignorado. O cache de score inclui o recorte
na chave.

As constantes de Telefonia (id 19) e das insígnias da Sebratel Empresas estão
nos dois lados (`registry.mjs` e `segmentation.ts`); o teste garante que são
iguais.

## Operação

- Os filtros só funcionam depois de uma **carga completa** com este código:
  a carga anterior não tem os quatro campos.
- Cada consulta da carga completa tem limite de **5 minutos**
  (`DB_ELLEVEN_STATEMENT_TIMEOUT_MS`; os demais scripts seguem com 2 minutos).
  A consulta de retiradas (`Q_WD_PROT`) é a mais pesada e roda sozinha, antes
  das demais. Consulta acima de 30 segundos aparece no log como
  "consulta lenta", e um erro de banco traz o nome da consulta.
- Override de consulta salvo na tela de Consultas para `Q_SAMPLE` ou para a
  base dos cancelados continua com o SQL antigo: sem a base nova (Telefonia,
  Sebratel Empresas, rádio) e sem a coluna `insignia_id`, que alimenta o
  filtro Empresa. Remover o override resolve.
