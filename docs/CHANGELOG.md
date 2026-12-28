# Changelog

## 1.0.0 — em desenvolvimento
- **Suporte (módulo novo)**: quantas vezes o cliente acionou e foi atendido remotamente por Suporte e COR (falha, configuração, senha, informação, ISA), sem agenda de campo, pela média por mês em até 12 meses, com a lista dos protocolos e filtro por equipe. Entra no Health Score geral como os demais; os pontos são proposta até a PMO validar.
- **Todos os módulos**: filtros de Faturamento, Empresa (Sebratel × Sebratel Empresas), Segmento (Fibra, Telefonia, Ambos) e Pessoa (PF, PJ) na barra de filtros. ([filtros](FILTROS_SEGMENTACAO.md#os-quatro-filtros))
- **Base**: contratos de Telefonia e da Sebratel Empresas sem conexão de internet passam a entrar. ([base](FILTROS_SEGMENTACAO.md#quem-entra-na-base))
- **Base**: rádio das quatro cidades da operação vendida sai da base ativa e das retiradas, reconhecido pelo equipamento; conversor de mídia conta como fibra, também nos cancelados. ([rádio](FILTROS_SEGMENTACAO.md#rádio))
- **Instalação**: os protocolos de telefonia voltam a contar. ([telefonia](FILTROS_SEGMENTACAO.md#telefonia-nos-módulos))
- **Cancelados e Retiradas**: a telefonia entra no lift da Pontuação IA, no histórico de score e no "% com retirada".
- **Dashboard**: módulo sem contratos no filtro aparece como "Nenhum contrato deste módulo no filtro" e fica fora da média do Health Score global.
- **Operação**: nova variável opcional `DB_ELLEVEN_STATEMENT_TIMEOUT_MS` (limite de cada consulta da carga completa, padrão 5 minutos). ([operação](FILTROS_SEGMENTACAO.md#operação))
