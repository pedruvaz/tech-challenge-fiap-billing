import { Orcamento } from './orcamento.entity';
import {
  OrcamentoInvalidoError,
  TransicaoInvalidaError,
} from './orcamento.errors';
import { itens, novoOrcamento } from '../testing/helpers';

describe('Orcamento', () => {
  it('gera pendente com total = soma(quantidade x preço) e token com validade de 7 dias', () => {
    const agora = new Date('2026-01-01T00:00:00Z');
    const o = novoOrcamento({ agora });
    expect(o.status).toBe('PENDENTE_APROVACAO');
    expect(o.valorTotalCentavos).toBe(20000);
    expect(o.ativo).toBe(true);
    expect(o.tokenAprovacao.length).toBeGreaterThan(20);
    expect(o.tokenExpirado(new Date('2026-01-07T00:00:00Z'))).toBe(false);
    expect(o.tokenExpirado(new Date('2026-01-09T00:00:00Z'))).toBe(true);
  });

  it.each([
    ['sem itens', { itens: [] }],
    ['osId vazio', { osId: ' ' }],
    ['quantidade zero', { itens: [{ ...itens[0], quantidade: 0 }] }],
    ['quantidade fracionada', { itens: [{ ...itens[0], quantidade: 1.5 }] }],
    ['preço negativo', { itens: [{ ...itens[0], precoUnitarioCentavos: -1 }] }],
    [
      'preço fracionado',
      { itens: [{ ...itens[0], precoUnitarioCentavos: 1.5 }] },
    ],
    [
      'quantidade acima de int32',
      { itens: [{ ...itens[0], quantidade: 2_147_483_648 }] },
    ],
    [
      'quantidade x preço do item acima de int32',
      {
        itens: [
          { ...itens[0], quantidade: 50_000, precoUnitarioCentavos: 50_000 },
        ],
      },
    ],
    [
      'total acima de int32',
      {
        itens: [
          { ...itens[0], quantidade: 3, precoUnitarioCentavos: 2_000_000_000 },
        ],
      },
    ],
  ])('rejeita %s', (_nome, over) => {
    expect(() => novoOrcamento(over)).toThrow(OrcamentoInvalidoError);
  });

  it('aprova só quando pendente', () => {
    const o = novoOrcamento();
    o.aprovar();
    expect(o.status).toBe('APROVADO');
    expect(() => o.aprovar()).toThrow(TransicaoInvalidaError);
    expect(() => o.recusar('x')).toThrow(TransicaoInvalidaError);
  });

  it('recusa com motivo (aparado) e não recusa de novo', () => {
    const o = novoOrcamento();
    o.recusar('  caro  ');
    expect(o.status).toBe('RECUSADO');
    expect(o.motivoRecusa).toBe('caro');
    expect(o.ativo).toBe(false);
    expect(() => o.recusar(undefined)).toThrow(TransicaoInvalidaError);
  });

  it('cancela pendente e aprovado, de forma idempotente', () => {
    const pendente = novoOrcamento();
    expect(pendente.cancelar()).toBe(true);
    expect(pendente.cancelar()).toBe(false);
    expect(pendente.status).toBe('CANCELADO');

    const aprovado = novoOrcamento();
    aprovado.aprovar();
    expect(aprovado.cancelar()).toBe(true);
    expect(aprovado.status).toBe('CANCELADO');
  });

  it('cancelar um recusado é no-op (compensação já satisfeita)', () => {
    const o = novoOrcamento();
    o.recusar(undefined);
    expect(o.cancelar()).toBe(false);
    expect(o.status).toBe('RECUSADO');
  });

  it('renova o token e o prazo só de orçamento pendente', () => {
    const o = novoOrcamento({ agora: new Date('2026-01-01T00:00:00Z') });
    const antigo = o.tokenAprovacao;
    const depois = new Date('2026-03-01T00:00:00Z');
    expect(o.tokenExpirado(depois)).toBe(true);
    o.renovarToken(depois);
    expect(o.tokenAprovacao).not.toBe(antigo);
    expect(o.tokenExpirado(depois)).toBe(false);
    o.aprovar();
    expect(() => o.renovarToken()).toThrow(TransicaoInvalidaError);
  });

  it('reconstitui sem aliasing dos itens', () => {
    const o = novoOrcamento();
    const copia = Orcamento.reconstituir({
      id: o.id,
      osId: o.osId,
      clienteNome: o.clienteNome,
      clienteEmail: o.clienteEmail,
      itens: [...o.itens],
      valorTotalCentavos: o.valorTotalCentavos,
      status: o.status,
      tokenAprovacao: o.tokenAprovacao,
      tokenExpiraEm: o.tokenExpiraEm,
      sagaId: o.sagaId,
      correlationId: o.correlationId,
      criadoEm: o.criadoEm,
      atualizadoEm: o.atualizadoEm,
    });
    expect(copia.itens).toEqual(o.itens);
    expect(copia.itens[0]).not.toBe(o.itens[0]);
  });
});
