# CSAT da URA ligado ao contrato

Como a pesquisa de satisfação da Native entra no Health Score, por que ela é
uma **régua de plano de ação** e não um indicador de pontuação, e o que
precisaria mudar para virar indicador.

Medições de 21/12/2026, contra os bancos de produção.

## De onde vem

Relatório **107** da Native (a pesquisa da URA), coletado por um fluxo do n8n
para `API_WebDeveloper.db_native_avaliations` no MariaDB. O ETL lê a tabela,
não a API da Native.

- Começa em **01/09/2026** — não há história antes disso.
- Só a `Nota1` vem preenchida, de **1 a 5**.
- Adesão de ~10% das ligações atendidas.
- Numa transferência a **mesma nota aparece nas duas pernas** da ligação.

A linha com `origem = 'matrix_pesquisa_20'` é da coleta antiga (pesquisa 20 do
MatrixGO, 44 linhas, parada em 2025). O ETL filtra `native_relatorio_107`.

## Por que não é pelo CPF nem pelo protocolo

A tabela tem as três chaves. Duas não servem:

| chave | preenchimento | serve? |
|---|---|---|
| `num_cpf` | **0 de 7.568** | não — está 100% vazio no 107 |
| `num_protocolo` | 7.568 de 7.568 | **não** — é o id interno da ligação na Native (17 dígitos derivados de epoch), não o protocolo do Voalle |
| `num_telefone` | 7.568 de 7.568 | sim, é a única |

O `num_protocolo` é a armadilha: está sempre preenchido e parece protocolo.
Juntar por ele contra os protocolos do Voalle casa com **nada**, e não dá erro
nenhum — só um indicador que fica vazio para sempre.

## O casamento

Telefone normalizado para **DDD + 8 dígitos finais**, tirando o `55` do DDI
quando sobram 12 ou 13 dígitos. A regra está em dois lugares e eles têm de
andar juntos:

- `Q_MARIA_CSAT`, em [`scripts/queries/registry.mjs`](../scripts/queries/registry.mjs)
- `normalizarTelefone()`, em [`scripts/csat.mjs`](../scripts/csat.mjs)

Comparar os **10 últimos dígitos** casa só 38,4%, porque um lado guarda o nono
dígito do celular e o outro nem sempre. Com DDD + 8 vai a **43,8%**. Celular e
fixo não colidem: o 8º dígito final de celular é 8 ou 9, o de fixo vai de 2 a 5.

O cruzamento acontece **no ETL**, não no backend, porque o snapshot não tem
telefone de propósito (`STRIP_FIELDS` em `fetch-clients.mjs`). Do snapshot sai
só nota, data e contagens — nenhum dado pessoal.

Campos escritos em cada contrato: `csatUltimaNota`, `csatUltimaEm`,
`csatRespostas`, `csatDetratoras`, `csatTelefoneCompartilhado`.

**Telefone dividido:** um telefone atende 1,19 contrato em média. A ligação foi
sobre um só e não há como saber qual, então a nota entra em todos e
`csatTelefoneCompartilhado` marca o caso (349 contratos). Descartar perderia
19% de uma amostra que já é pequena.

## Cobertura — por que não é indicador

```
90.925 contratos na base
 4.125 telefones na pesquisa (180 dias)
 1.989 contratos casaram ............. 2,19% da base
   166 com última nota 1-2 (180 dias)
    46 com última nota 1-2 (30 dias) .. o que a régua devolve
```

Dois motivos para não pontuar com isso:

1. **2,19% de cobertura.** Um indicador que deixa 98% da base neutra não move a
   nota de ninguém e dá a impressão de que o canal foi medido. É o mesmo
   problema do sinal óptico — ver [SINAL_OPTICO.md](SINAL_OPTICO.md).
2. **Autosseleção.** 87,8% das notas são 4 ou 5, e a nota mensal subiu de 85%
   para 92%. A pesquisa mede quem teve paciência de ficar na linha até o fim,
   não quem está satisfeito.

Como **lista de trabalho**, ao contrário, presta: ~46 contratos por mês com
nome, contrato e insatisfação declarada. Por isso entrou como critério de
régua no módulo de Planos de Ação (`definicao.csat`, em
[`server/actionPlans/runner.mjs`](../server/actionPlans/runner.mjs)) e não como
indicador do Relacionamento.

## O que faria virar indicador

Os 43,8% não são um limite da ideia, são um defeito da coleta. Dois pedidos à
Native resolveriam:

1. **Preencher `num_cpf`** — a coluna já existe, só vem vazia.
2. Melhor ainda: gravar o **protocolo do Voalle** no atendimento, para a nota
   colar no atendimento certo em vez de num telefone que pode ser de outra
   pessoa da casa.

Com qualquer um dos dois, o casamento vira exato. Faltaria ainda subir a
adesão (10,6%) para a cobertura deixar de ser anedótica.
