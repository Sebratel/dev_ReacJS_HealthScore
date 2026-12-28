// ─────────────────────────────────────────────────────────────────────────
// Catálogo de regras do Painel de Exceções (falhas de processo).
//
// O painel NÃO altera notas do Health Score. Cada regra é um teste objetivo;
// critérios, severidade e área abaixo são PROPOSTAS a validar pela PMO, que
// ajusta severidade, área, ação, meta e liga/desliga pela própria tela.
//
// Mudou o critério de uma regra? Aumente `versao`: a tabela de evolução marca
// a partir de qual mês o conceito mudou.
// ─────────────────────────────────────────────────────────────────────────

export const MODULOS = {
  financial: 'Financeiro',
  commercial: 'Comercial',
  connection: 'Conexão',
  network: 'Rede',
  field: 'Manutenção',
  installation: 'Instalação',
  relationship: 'Relacionamento',
  support: 'Suporte',
}

export const SEVERIDADES = ['alta', 'media', 'baixa']

// `codigos`: códigos de improdutiva que reprovam (por módulo).
export const REGRAS = [
  {
    id: 'EXC01', versao: 1, tipo: 'pedido', modulos: ['field'],
    nome: '"A pedido do cliente" com visita no mesmo dia da abertura',
    criterio: 'Protocolo marcado como "Pedido do Cliente" e agendado para o mesmo dia em que foi aberto. A pedido é quando o cliente escolhe uma data futura.',
    severidade: 'media', area: 'Atendimento',
    acao: 'Reforçar quando marcar "Conforme agenda" e quando marcar "Pedido do cliente".',
    campoData: 'abertura do protocolo',
  },
  {
    id: 'EXC02', versao: 1, tipo: 'improdutiva', modulos: ['field', 'installation'],
    codigos: () => ['2.015'],
    nome: 'Visita improdutiva sem código de motivo',
    criterio: 'Relato da visita marcado como improdutivo (2.015) sem código MAN, INST ou OPER.',
    severidade: 'baixa', area: 'Campo',
    acao: 'Exigir o código de motivo no fechamento da visita.',
    campoData: 'data do relato da visita',
  },
  {
    id: 'EXC03', versao: 1, tipo: 'improdutiva', modulos: ['field', 'installation'],
    codigos: (modulo, codigo) => codigo.startsWith(modulo === 'field' ? 'INST.' : 'MAN.'),
    nome: 'Código de motivo de outra área',
    criterio: 'Código INST em protocolo de manutenção, ou código MAN em protocolo de instalação.',
    severidade: 'baixa', area: 'Campo',
    acao: 'Orientar o técnico a usar a lista de códigos da área do protocolo.',
    campoData: 'data do relato da visita',
  },
  {
    id: 'EXC04', versao: 1, tipo: 'improdutiva', modulos: ['field', 'installation'],
    codigos: () => ['OPER.002', '2.016'],
    nome: 'Visita perdida por erro do backoffice',
    criterio: 'Improdutiva com código OPER.002 ou 2.016.',
    severidade: 'alta', area: 'Backoffice',
    acao: 'Revisar a conferência do pedido antes de enviar a visita.',
    campoData: 'data do relato da visita',
  },
  {
    id: 'EXC05', versao: 1, tipo: 'improdutiva', modulos: ['field', 'installation'],
    codigos: () => ['OPER.001', 'MAN.013'],
    nome: 'Ordem não colocada na caixa do técnico',
    criterio: 'Improdutiva com código OPER.001 ou MAN.013.',
    severidade: 'alta', area: 'Operacional',
    acao: 'Conferir a fila do técnico contra a agenda no início do dia.',
    campoData: 'data do relato da visita',
  },
  {
    id: 'EXC06', versao: 1, tipo: 'improdutiva', modulos: ['installation', 'field'],
    codigos: () => ['INST.007', 'INST.017'],
    nome: 'Visita perdida por erro operacional',
    criterio: 'Improdutiva com código INST.007 ou INST.017.',
    severidade: 'alta', area: 'Operacional',
    acao: 'Analisar a causa do erro e ajustar o procedimento de agendamento.',
    campoData: 'data do relato da visita',
  },
  {
    id: 'EXC07', versao: 1, tipo: 'improdutiva', modulos: ['installation', 'field'],
    codigos: () => ['INST.008', 'INST.009'],
    nome: 'Visita perdida por erro comercial',
    criterio: 'Improdutiva com código INST.008 ou INST.009.',
    severidade: 'alta', area: 'Comercial',
    acao: 'Revisar as informações coletadas na venda antes do agendamento.',
    campoData: 'data do relato da visita',
  },
]

export function reprova(regra, modulo, codigo) {
  if (regra.tipo !== 'improdutiva' || !regra.modulos.includes(modulo) || !codigo) return false
  const lista = regra.codigos(modulo, codigo)
  return Array.isArray(lista) ? lista.includes(codigo) : lista === true
}
