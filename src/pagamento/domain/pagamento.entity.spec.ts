import { Pagamento } from './pagamento.entity';
import {
  PagamentoInvalidoError,
  TransicaoInvalidaError,
} from './pagamento.errors';
import { novoPagamento } from '../testing/helpers';

describe('Pagamento', () => {
  it('nasce PENDENTE e vigente, com id próprio ou o informado', () => {
    const p = novoPagamento();
    expect(p.status).toBe('PENDENTE');
    expect(p.vigente).toBe(true);
    expect(p.pendente).toBe(true);
    expect(p.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(novoPagamento({ id: 'meu-id' }).id).toBe('meu-id');
  });

  it.each([
    ['osId vazio', { osId: ' ' }],
    ['orcamentoId vazio', { orcamentoId: '' }],
    ['valor zero', { valorCentavos: 0 }],
    ['valor fracionado', { valorCentavos: 10.5 }],
    ['valor acima de int32', { valorCentavos: 3_000_000_000 }],
    ['link vazio', { linkPagamento: ' ' }],
  ])('rejeita %s', (_nome, over) => {
    expect(() => novoPagamento(over)).toThrow(PagamentoInvalidoError);
  });

  it('confirma guardando o id do Mercado Pago, só uma vez', () => {
    const p = novoPagamento();
    p.confirmar('123');
    expect(p.status).toBe('PAGO');
    expect(p.mercadoPagoPaymentId).toBe('123');
    expect(p.vigente).toBe(true);
    expect(p.pendente).toBe(false);
    expect(() => p.confirmar('123')).toThrow(TransicaoInvalidaError);
    expect(() => p.recusar()).toThrow(TransicaoInvalidaError);
  });

  it('recusa e deixa de ser vigente', () => {
    const p = novoPagamento();
    p.recusar();
    expect(p.status).toBe('RECUSADO');
    expect(p.vigente).toBe(false);
    expect(() => p.confirmar('1')).toThrow(TransicaoInvalidaError);
  });

  it('reconstitui com todos os campos', () => {
    const p = novoPagamento();
    const copia = Pagamento.reconstituir({
      id: p.id,
      osId: p.osId,
      orcamentoId: p.orcamentoId,
      valorCentavos: p.valorCentavos,
      status: p.status,
      linkPagamento: p.linkPagamento,
      sagaId: p.sagaId,
      correlationId: p.correlationId,
      criadoEm: p.criadoEm,
      atualizadoEm: p.atualizadoEm,
    });
    expect(copia.id).toBe(p.id);
    expect(copia.sagaId).toBe('saga-1');
    expect(copia.correlationId).toBe('corr-1');
    expect(copia.criadoEm).toBe(p.criadoEm);
    expect(copia.atualizadoEm).toBe(p.atualizadoEm);
  });
});
