import { RESPOSTAS } from '../../../contracts/mensagens';
import { Estorno } from '../../domain/estorno.entity';
import { TransicaoInvalidaError } from '../../domain/pagamento.errors';
import {
  criarAmbientePagamento,
  novoPagamento,
  pagamentoPago,
  respostas,
  saga,
} from '../../testing/helpers';
import { lerConfigEstorno } from '../estorno.config';
import { GatewayDePagamentoError } from '../ports/gateway-de-pagamento';

const erroDeRede = () => new GatewayDePagamentoError('rede', undefined, true);

describe('EstornarPagamentoUseCase', () => {
  it('estorna o pagamento PAGO, registra o estorno e responde pagamento-estornado', async () => {
    const env = criarAmbientePagamento();
    const { orcamento, pagamentoId } = await pagamentoPago(env);
    const estornarNoGateway = jest.spyOn(env.gateway, 'estornar');

    await env.estornar.executar({ osId: orcamento.osId, ...saga });

    expect(estornarNoGateway).toHaveBeenCalledWith(expect.any(String), {
      idempotencyKey: `estorno-${pagamentoId}`,
    });
    expect((await env.pagamentos.buscarPorId(pagamentoId))?.status).toBe(
      'ESTORNADO',
    );
    const estorno = await env.estornos.buscarPorPagamentoId(pagamentoId);
    expect(estorno).toMatchObject({ valorCentavos: 20000 });
    const [resposta] = await respostas(env.outbox);
    expect(resposta).toMatchObject({
      type: RESPOSTAS.pagamentoEstornado,
      sagaId: 'saga-1',
      correlationId: 'corr-1',
      payload: {
        pagamentoId,
        osId: orcamento.osId,
        valorEstornadoCentavos: 20000,
        mercadoPagoRefundId: estorno?.mercadoPagoRefundId,
      },
    });
  });

  it('já estornado: responde de novo com os dados gravados sem chamar o MP', async () => {
    const env = criarAmbientePagamento();
    const { orcamento } = await pagamentoPago(env);
    await env.estornar.executar({ osId: orcamento.osId, ...saga });
    const [primeira] = await respostas(env.outbox);
    for (const { envelope } of await env.outbox.pullPending(10)) {
      await env.outbox.markPublished(envelope.messageId);
    }
    env.gateway.chamadasDeEstorno = 0;

    await env.estornar.executar({ osId: orcamento.osId, ...saga });

    expect(env.gateway.chamadasDeEstorno).toBe(0);
    const [segunda] = await respostas(env.outbox);
    expect(segunda.payload).toEqual(primeira.payload);
  });

  it('já estornado sem registro de estorno: responde com valor 0', async () => {
    const env = criarAmbientePagamento();
    const p = novoPagamento({ osId: 'os-9' });
    p.confirmar('1');
    p.estornar();
    await env.pagamentos.salvar(p);
    await env.estornar.executar({ osId: 'os-9', ...saga });
    const [resposta] = await respostas(env.outbox);
    expect(resposta.payload).toMatchObject({
      pagamentoId: p.id,
      valorEstornadoCentavos: 0,
    });
  });

  it('retenta com backoff exponencial e conclui na 2ª tentativa', async () => {
    const env = criarAmbientePagamento();
    const { orcamento } = await pagamentoPago(env);
    env.gateway.programarFalhaDeEstorno(erroDeRede(), 1);

    await env.estornar.executar({ osId: orcamento.osId, ...saga });

    expect(env.gateway.chamadasDeEstorno).toBe(2);
    expect(env.esperas).toEqual([500]);
    const [resposta] = await respostas(env.outbox);
    expect(resposta.type).toBe(RESPOSTAS.pagamentoEstornado);
  });

  it('esgota as tentativas (500, 1000) e lança sem gravar nada', async () => {
    const env = criarAmbientePagamento();
    const { orcamento, pagamentoId } = await pagamentoPago(env);
    const erro = new GatewayDePagamentoError('MP 503', 503, true);
    env.gateway.programarFalhaDeEstorno(erro);

    await expect(
      env.estornar.executar({ osId: orcamento.osId, ...saga }),
    ).rejects.toBe(erro);

    expect(env.gateway.chamadasDeEstorno).toBe(3);
    expect(env.esperas).toEqual([500, 1000]);
    expect((await env.pagamentos.buscarPorId(pagamentoId))?.status).toBe(
      'PAGO',
    );
    expect(await respostas(env.outbox)).toHaveLength(0);
  });

  it('4xx não retentável lança na hora, sem retentar', async () => {
    const env = criarAmbientePagamento();
    const { orcamento } = await pagamentoPago(env);
    env.gateway.programarFalhaDeEstorno(
      new GatewayDePagamentoError('MP 400', 400, false),
    );
    await expect(
      env.estornar.executar({ osId: orcamento.osId, ...saga }),
    ).rejects.toBeInstanceOf(GatewayDePagamentoError);
    expect(env.gateway.chamadasDeEstorno).toBe(1);
    expect(env.esperas).toEqual([]);
  });

  it.each(['refunded', 'charged_back'])(
    '4xx no estorno com o pagamento já %s no MP: trata como estornado, sem refund id',
    async (statusNoMp) => {
      const env = criarAmbientePagamento();
      const { orcamento, pagamentoId, mercadoPagoPaymentId } =
        await pagamentoPago(env);
      env.gateway.programarFalhaDeEstorno(
        new GatewayDePagamentoError('MP 400', 400, false),
      );
      env.gateway.pagamentos.get(mercadoPagoPaymentId)!.status = statusNoMp;

      await env.estornar.executar({ osId: orcamento.osId, ...saga });

      expect(env.gateway.chamadasDeEstorno).toBe(1);
      expect((await env.pagamentos.buscarPorId(pagamentoId))?.status).toBe(
        'ESTORNADO',
      );
      const estorno = await env.estornos.buscarPorPagamentoId(pagamentoId);
      expect(estorno?.mercadoPagoRefundId).toBeNull();
      expect(estorno?.valorCentavos).toBe(20000);
      const [resposta] = await respostas(env.outbox);
      expect(resposta).toMatchObject({
        type: RESPOSTAS.pagamentoEstornado,
        payload: {
          pagamentoId,
          osId: orcamento.osId,
          valorEstornadoCentavos: 20000,
          mercadoPagoRefundId: null,
        },
      });
    },
  );

  it('4xx no estorno com o pagamento ainda aprovado no MP: lança para a DLQ', async () => {
    const env = criarAmbientePagamento();
    const { orcamento, pagamentoId } = await pagamentoPago(env);
    env.gateway.programarFalhaDeEstorno(
      new GatewayDePagamentoError('MP 400', 400, false),
    );
    const consultar = jest.spyOn(env.gateway, 'consultarPagamento');
    await expect(
      env.estornar.executar({ osId: orcamento.osId, ...saga }),
    ).rejects.toThrow('MP 400');
    expect(consultar).toHaveBeenCalledTimes(1);
    expect((await env.pagamentos.buscarPorId(pagamentoId))?.status).toBe(
      'PAGO',
    );
    expect(await respostas(env.outbox)).toHaveLength(0);
  });

  it('4xx no estorno e a consulta também falha: lança o erro original do estorno', async () => {
    const env = criarAmbientePagamento();
    const { orcamento } = await pagamentoPago(env);
    env.gateway.programarFalhaDeEstorno(
      new GatewayDePagamentoError('MP 400', 400, false),
    );
    jest
      .spyOn(env.gateway, 'consultarPagamento')
      .mockRejectedValue(new GatewayDePagamentoError('fora', 503, true));
    await expect(
      env.estornar.executar({ osId: orcamento.osId, ...saga }),
    ).rejects.toThrow('MP 400');
  });

  it('erro retentável esgotado não consulta o pagamento', async () => {
    const env = criarAmbientePagamento();
    const { orcamento } = await pagamentoPago(env);
    env.gateway.programarFalhaDeEstorno(erroDeRede());
    const consultar = jest.spyOn(env.gateway, 'consultarPagamento');
    await expect(
      env.estornar.executar({ osId: orcamento.osId, ...saga }),
    ).rejects.toBeInstanceOf(GatewayDePagamentoError);
    expect(consultar).not.toHaveBeenCalled();
  });

  it('erro que não é do gateway não é retentado', async () => {
    const env = criarAmbientePagamento();
    const { orcamento } = await pagamentoPago(env);
    jest.spyOn(env.gateway, 'estornar').mockRejectedValue(new Error('bug'));
    await expect(
      env.estornar.executar({ osId: orcamento.osId, ...saga }),
    ).rejects.toThrow('bug');
    expect(env.esperas).toEqual([]);
  });

  it('PAGO sem id do MP é inconsistência e lança', async () => {
    const env = criarAmbientePagamento();
    const p = novoPagamento({ osId: 'os-7' });
    p.confirmar('x');
    await env.pagamentos.salvar(p);
    const quebrado = (await env.pagamentos.buscarPorId(p.id))!;
    jest
      .spyOn(quebrado, 'mercadoPagoPaymentId', 'get')
      .mockReturnValue(undefined);
    jest.spyOn(env.pagamentos, 'buscarPorOsId').mockResolvedValue([quebrado]);
    await expect(
      env.estornar.executar({ osId: 'os-7', ...saga }),
    ).rejects.toThrow('sem mercadoPagoPaymentId');
    expect(env.gateway.chamadasDeEstorno).toBe(0);
  });

  it('OS com pagamento PENDENTE: cancela e responde valor 0', async () => {
    const env = criarAmbientePagamento();
    const orcamento = await env.orcamentoAprovado();
    const { pagamento } = await env.cobrar.executar({
      osId: orcamento.osId,
      orcamentoId: orcamento.id,
      ...saga,
    });
    for (const { envelope } of await env.outbox.pullPending(10)) {
      await env.outbox.markPublished(envelope.messageId);
    }

    await env.estornar.executar({ osId: orcamento.osId, ...saga });

    expect((await env.pagamentos.buscarPorId(pagamento.id))?.status).toBe(
      'CANCELADO',
    );
    expect(env.gateway.chamadasDeEstorno).toBe(0);
    const [resposta] = await respostas(env.outbox);
    expect(resposta.payload).toEqual({
      pagamentoId: pagamento.id,
      osId: orcamento.osId,
      valorEstornadoCentavos: 0,
      mercadoPagoRefundId: null,
    });
  });

  it('OS sem pagamento: responde com pagamentoId null e valor 0', async () => {
    const env = criarAmbientePagamento();
    await env.estornar.executar({ osId: 'os-sem-pagamento', ...saga });
    const [resposta] = await respostas(env.outbox);
    expect(resposta.payload).toEqual({
      pagamentoId: null,
      osId: 'os-sem-pagamento',
      valorEstornadoCentavos: 0,
      mercadoPagoRefundId: null,
    });
  });

  it('OS com pagamento recusado: não muda nada e referencia o pagamento', async () => {
    const env = criarAmbientePagamento();
    const p = novoPagamento({ osId: 'os-r' });
    p.recusar();
    await env.pagamentos.salvar(p);
    await env.estornar.executar({ osId: 'os-r', ...saga });
    expect((await env.pagamentos.buscarPorId(p.id))?.status).toBe('RECUSADO');
    const [resposta] = await respostas(env.outbox);
    expect(resposta.payload).toMatchObject({
      pagamentoId: p.id,
      valorEstornadoCentavos: 0,
    });
  });
});

describe('Pagamento (estorno e cancelamento) e Estorno', () => {
  it('cancela só pendente e estorna só pago', () => {
    const pendente = novoPagamento();
    expect(() => pendente.estornar()).toThrow(TransicaoInvalidaError);
    pendente.cancelar();
    expect(pendente.status).toBe('CANCELADO');
    expect(pendente.vigente).toBe(false);
    expect(() => pendente.cancelar()).toThrow(TransicaoInvalidaError);

    const pago = novoPagamento();
    pago.confirmar('1');
    expect(() => pago.cancelar()).toThrow(TransicaoInvalidaError);
    pago.estornar();
    expect(pago.status).toBe('ESTORNADO');
    expect(() => pago.estornar()).toThrow(TransicaoInvalidaError);
  });

  it('Estorno registra e reconstitui', () => {
    const e = Estorno.registrar({
      pagamentoId: 'p',
      valorCentavos: 10,
      mercadoPagoRefundId: 'r',
    });
    expect(
      Estorno.reconstituir({
        ...e,
        id: e.id,
        pagamentoId: 'p',
        valorCentavos: 10,
        mercadoPagoRefundId: 'r',
        criadoEm: e.criadoEm,
      }).id,
    ).toBe(e.id);
    expect(e.criadoEm).toBeInstanceOf(Date);
  });
});

describe('lerConfigEstorno', () => {
  it('usa defaults 3 e 500 e lê o ambiente', async () => {
    const padrao = lerConfigEstorno({});
    expect(padrao.maxTentativas).toBe(3);
    expect(padrao.backoffMs).toBe(500);
    const custom = lerConfigEstorno({
      ESTORNO_MAX_TENTATIVAS: '5',
      ESTORNO_BACKOFF_MS: '10',
    });
    expect(custom).toMatchObject({ maxTentativas: 5, backoffMs: 10 });
    expect(
      lerConfigEstorno({ ESTORNO_MAX_TENTATIVAS: 'x' }).maxTentativas,
    ).toBe(3);
    await expect(custom.sleep(1)).resolves.toBeUndefined();
  });
});
