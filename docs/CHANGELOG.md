# Changelog

## 1.0.0 — em desenvolvimento
- **Suporte (módulo novo)**: quantas vezes o cliente acionou por motivo técnico (código MNT ou MDP) e foi atendido remotamente por Suporte e COR, sem agenda de campo, pela média por mês na janela, com a lista dos protocolos e filtro por equipe. O reparo corporativo do time interno também conta aqui. Um protocolo nunca conta no Suporte e no Relacionamento ao mesmo tempo.
- **Todos os módulos**: janela móvel de 12 meses fechados mais o mês corrente, até o dia anterior à carga; nos cancelados, até a data do cancelamento. A Conexão usa 90 dias e a Rede 12 meses de calendário.
- **Nota geral**: pesos por módulo, editáveis em Configurar › Health Score (só admin), com histórico de quem mudou. Quando falta um módulo, o peso é redistribuído entre os presentes.
- **Configurar**: peso travado por regra aparece com cadeado e ignora o valor salvo; faixa que saiu da régua não volta pela configuração gravada.
- **Financeiro**: um indicador de atraso para faturas pagas e em aberto; ponto positivo só para quem não atrasou; renegociação e desbloqueio por confiança contados por evento, eventual ou recorrente; bloqueio indevido não conta. Contrato sem fatura vencida fica fora do módulo.
- **Comercial**: Tempo de Contrato em faixas mensais; Cidade e Bairro só são avaliados com 100 clientes ativos ou mais.
- **Conexão**: quedas por dias com evento em 90 dias; potência relativa à PON somando com a absoluta; pontos ajustados para o pior caso fechar em 100; contrato com mais de uma conexão não pontua.
- **Rede**: tabela de Eventos de Massiva em 12 meses (vale a pior linha); massiva cancelada ou aberta por erro não conta; infraestrutura cruzada por contrato.
- **Relacionamento**: régua nova da quantidade de protocolos; atendimento no prazo vale 0.
- **Manutenção e Instalação**: improdutiva da empresa −5 e do cliente −1, duas ou mais valem −5; mais reagendamentos que improdutivas tira 1 ponto por protocolo.
- **Manutenção**: preventivo executado soma 10 por mês; pedido do cliente atendido vale 0 e não atendido −5; Média de SLA em horas, sem os pedidos do cliente.
- **Instalação**: pontos novos da jornada e do SLA; instalação antecipada soma 10; chuva e improdutiva sem código têm peso travado em 0; corporativo conta com agenda de campo ou patrimônio alocado.
- **Exceções (tela nova)**: falhas de processo por mês e por regra, com exportação em CSV. Usa `PMO_EMAILS` e `EXCECOES_AUTO`.
- **Todos os módulos**: filtros de Faturamento, Empresa (Sebratel × Sebratel Empresas), Segmento (Fibra, Telefonia, Ambos) e Pessoa (PF, PJ) na barra de filtros. ([filtros](FILTROS_SEGMENTACAO.md#os-quatro-filtros))
- **Base**: contratos de Telefonia e da Sebratel Empresas sem conexão de internet passam a entrar. ([base](FILTROS_SEGMENTACAO.md#quem-entra-na-base))
- **Base**: rádio das quatro cidades da operação vendida sai da base ativa e das retiradas, reconhecido pelo equipamento; conversor de mídia conta como fibra, também nos cancelados. ([rádio](FILTROS_SEGMENTACAO.md#rádio))
- **Instalação**: os protocolos de telefonia voltam a contar. ([telefonia](FILTROS_SEGMENTACAO.md#telefonia-nos-módulos))
- **Cancelados e Retiradas**: a telefonia entra no lift da Pontuação IA, no histórico de score e no "% com retirada".
- **Dashboard**: módulo sem contratos no filtro aparece como "Nenhum contrato deste módulo no filtro" e fica fora da média do Health Score global.
- **Operação**: nova variável opcional `DB_ELLEVEN_STATEMENT_TIMEOUT_MS` (limite de cada consulta da carga completa, padrão 5 minutos). ([operação](FILTROS_SEGMENTACAO.md#operação))
