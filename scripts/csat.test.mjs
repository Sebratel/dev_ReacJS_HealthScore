// ─────────────────────────────────────────────────────────────────────────
// CSAT ligado ao contrato pelo telefone.
//
// O risco que mais importa aqui não é errar uma conta: é o casamento cair
// para ZERO em silêncio. Se a normalização do SQL (Q_MARIA_CSAT) e a do JS
// (normalizarTelefone) divergirem, nenhuma exceção acontece — o CSAT
// simplesmente "não aparece", e isso é indistinguível de "ninguém respondeu".
// Por isso o primeiro teste compara as duas regras.
// ─────────────────────────────────────────────────────────────────────────
import { describe, it, expect } from 'vitest'
import { normalizarTelefone, aplicarCsat } from './csat.mjs'
import { QUERIES } from './queries/registry.mjs'

const sqlCsat = QUERIES.find((q) => q.id === 'Q_MARIA_CSAT').sql

describe('normalização do telefone', () => {
  it('celular, fixo e formatado caem na mesma chave DDD + 8', () => {
    expect(normalizarTelefone('51981014192')).toBe('5181014192')   // celular, 11
    expect(normalizarTelefone('(51) 98101-4192')).toBe('5181014192')
    expect(normalizarTelefone('5133334444')).toBe('5133334444')    // fixo, 10
  })

  it('tira o 55 do DDI sem comer o DDD 55', () => {
    expect(normalizarTelefone('555181014192')).toBe('5181014192')   // 55 + DDD 51
    expect(normalizarTelefone('5551981014192')).toBe('5181014192')
    // DDD 55 (Santa Maria) com 11 dígitos NÃO é DDI: tem de sobreviver.
    expect(normalizarTelefone('55981014192')).toBe('5581014192')
  })

  it('ramal interno e lixo viram null (nunca casam por acidente)', () => {
    for (const v of ['1409', '1011', '', null, undefined, 'abc', '123456789']) {
      expect(normalizarTelefone(v)).toBeNull()
    }
  })

  it('celular e fixo do mesmo assinante não colidem', () => {
    // O 8º dígito final de celular é 8 ou 9; o de fixo vai de 2 a 5. É isso
    // que permite ignorar o nono dígito sem juntar duas linhas diferentes.
    expect(normalizarTelefone('51981014192')).not.toBe(normalizarTelefone('5131014192'))
  })

  it('o SQL usa a MESMA regra do JS', () => {
    // Guarda de TEXTO: prova que as duas pontas carregam as mesmas constantes
    // (12/13 dígitos, prefixo 55, DDD + 8 finais). Não prova a semântica do
    // MariaDB — para isso a query foi conferida contra o banco real. Mas pega
    // o caso que importa: alguém mexer num lado e esquecer o outro.
    expect(sqlCsat).toMatch(/length\(d\)\s+in\s+\(12,\s*13\)/)
    expect(sqlCsat).toMatch(/left\(d,\s*2\)\s*=\s*'55'/)
    expect(sqlCsat).toMatch(/left\(sd,\s*2\)/)
    expect(sqlCsat).toMatch(/right\(sd,\s*8\)/)
    expect(sqlCsat).toMatch(/length\(regexp_replace\(num_telefone, '\[\^0-9\]', ''\)\) >= 10/)
  })

  it('o SQL deduplica a transferência e só pega o relatório 107', () => {
    expect(sqlCsat).toMatch(/origem = 'native_relatorio_107'/)
    expect(sqlCsat).toMatch(/partition by cod_atendimento, nom_pergunta/)
  })
})

const contrato = (id, phone) => ({ clientId: id, contractNumber: id, phone })
const linha = (telefone, nota, em, respostas = 1, detratoras = 0) =>
  ({ telefone, ultima_nota: nota, ultima_em: em, respostas, detratoras })

describe('aplicarCsat', () => {
  it('casa pelo telefone normalizado, mesmo com formatos diferentes', () => {
    const clients = [contrato('C-1', '(51) 98101-4192'), contrato('C-2', '5133334444')]
    const r = aplicarCsat(clients, [
      linha('5181014192', 2, new Date('2026-12-01T10:00:00Z'), 1, 1),
      linha('5133334444', 5, new Date('2026-12-02T10:00:00Z')),
    ])
    expect(clients[0].csatUltimaNota).toBe(2)
    expect(clients[0].csatUltimaEm).toBe('2026-12-01T10:00:00.000Z')
    expect(clients[1].csatUltimaNota).toBe(5)
    expect(r).toMatchObject({ comCsat: 2, detratores: 1 })
  })

  it('quem não respondeu fica com os campos vazios, não ausentes', () => {
    const clients = [contrato('C-1', '51999999999')]
    aplicarCsat(clients, [])
    // Campo ausente e campo nulo se comportam diferente na régua; aqui tem
    // de ser nulo, explícito.
    expect(clients[0]).toMatchObject({
      csatUltimaNota: null, csatUltimaEm: null,
      csatRespostas: 0, csatDetratoras: 0, csatTelefoneCompartilhado: false,
    })
  })

  it('telefone dividido por dois contratos marca os DOIS', () => {
    // A ligação foi sobre um só, e não há como saber qual. Entra nos dois e
    // fica marcado — descartar perderia 19% de uma amostra já pequena.
    const clients = [contrato('C-1', '51981014192'), contrato('C-2', '51 98101-4192')]
    const r = aplicarCsat(clients, [linha('5181014192', 1, new Date('2026-12-01T10:00:00Z'), 1, 1)])
    expect(clients[0].csatUltimaNota).toBe(1)
    expect(clients[1].csatUltimaNota).toBe(1)
    expect(clients[0].csatTelefoneCompartilhado).toBe(true)
    expect(clients[1].csatTelefoneCompartilhado).toBe(true)
    expect(r.compartilhados).toBe(2)
  })

  it('telefone de um contrato só NÃO é marcado como dividido', () => {
    const clients = [contrato('C-1', '51981014192'), contrato('C-2', '5133334444')]
    aplicarCsat(clients, [linha('5181014192', 4, new Date('2026-12-01T10:00:00Z'))])
    expect(clients[0].csatTelefoneCompartilhado).toBe(false)
  })

  it('ramal interno na pesquisa não casa com contrato nenhum', () => {
    const clients = [contrato('C-1', '1409')]
    const r = aplicarCsat(clients, [linha('1409', 1, new Date('2026-12-01T10:00:00Z'), 1, 1)])
    expect(clients[0].csatUltimaNota).toBeNull()
    expect(r.comCsat).toBe(0)
  })

  it('data inválida vira null em vez de NaN', () => {
    const clients = [contrato('C-1', '51981014192')]
    aplicarCsat(clients, [linha('5181014192', 2, 'nao e data', 1, 1)])
    expect(clients[0].csatUltimaEm).toBeNull()
  })
})
