import { GatewayDePagamentoError } from '../../application/ports/gateway-de-pagamento';
import { FakeGatewayDePagamento } from './fake-gateway-de-pagamento';
import {
  lerConfigMercadoPago,
  type MercadoPagoConfig,
} from './mercado-pago.config';
import { MercadoPagoGateway } from './mercado-pago.gateway';

const config: MercadoPagoConfig = {
  accessToken: 'TOKEN-DE-TESTE',
  notificationUrl: 'https://api.test/webhooks/mercado-pago',
  sandbox: false,
  timeoutMs: 5000,
};

const entrada = {
  pagamentoId: 'pag-1',
  descricao: 'Ordem de serviço os-1',
  valorCentavos: 20050,
  emailPagador: 'maria@example.com',
};

function json(corpo: unknown, status = 200) {
  return new Response(JSON.stringify(corpo), { status });
}

describe('MercadoPagoGateway', () => {
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch');
  });
  afterEach(() => jest.restoreAllMocks());

  function chamada() {
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    return {
      url,
      init,
      headers: init.headers as Record<string, string>,
      corpo: init.body ? (JSON.parse(init.body as string) as unknown) : null,
    };
  }

  it('cria a preferência no Checkout Pro e devolve o init_point', async () => {
    fetchSpy.mockResolvedValue(
      json({
        init_point: 'https://mp/init',
        sandbox_init_point: 'https://mp/sb',
      }),
    );
    const r = await new MercadoPagoGateway(config).criarCobranca(entrada);

    expect(r).toEqual({ linkPagamento: 'https://mp/init' });
    const { url, init, headers, corpo } = chamada();
    expect(url).toBe('https://api.mercadopago.com/checkout/preferences');
    expect(init.method).toBe('POST');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(headers.Authorization).toBe('Bearer TOKEN-DE-TESTE');
    expect(headers['X-Idempotency-Key']).toBe('pag-1');
    expect(corpo).toEqual({
      items: [
        {
          title: 'Ordem de serviço os-1',
          quantity: 1,
          unit_price: 200.5,
          currency_id: 'BRL',
        },
      ],
      external_reference: 'pag-1',
      notification_url: 'https://api.test/webhooks/mercado-pago',
      payer: { email: 'maria@example.com' },
    });
  });

  it('usa o sandbox_init_point quando MERCADO_PAGO_SANDBOX=true', async () => {
    fetchSpy.mockResolvedValue(
      json({
        init_point: 'https://mp/init',
        sandbox_init_point: 'https://mp/sb',
      }),
    );
    const r = await new MercadoPagoGateway({
      ...config,
      sandbox: true,
    }).criarCobranca(entrada);
    expect(r.linkPagamento).toBe('https://mp/sb');
  });

  it('resposta sem link é erro não retentável', async () => {
    fetchSpy.mockResolvedValue(json({}));
    await expect(
      new MercadoPagoGateway(config).criarCobranca(entrada),
    ).rejects.toMatchObject({ retentavel: false });
  });

  it('consulta o pagamento e converte o valor para centavos', async () => {
    fetchSpy.mockResolvedValue(
      json({
        id: 123,
        status: 'approved',
        external_reference: 'pag-1',
        transaction_amount: 200.1,
      }),
    );
    const r = await new MercadoPagoGateway(config).consultarPagamento('123');
    expect(r).toEqual({
      id: '123',
      status: 'approved',
      externalReference: 'pag-1',
      valorCentavos: 20010,
    });
    const { url, init, corpo } = chamada();
    expect(url).toBe('https://api.mercadopago.com/v1/payments/123');
    expect(init.method).toBe('GET');
    expect(corpo).toBeNull();
  });

  it('consulta sem external_reference devolve null', async () => {
    fetchSpy.mockResolvedValue(
      json({ id: 1, status: 'pending', transaction_amount: 1 }),
    );
    const r = await new MercadoPagoGateway(config).consultarPagamento('1');
    expect(r.externalReference).toBeNull();
  });

  it.each([
    [400, false],
    [404, false],
    [429, true],
    [500, true],
    [503, true],
  ])(
    'HTTP %i vira erro tipado (retentável: %s)',
    async (status, retentavel) => {
      fetchSpy.mockResolvedValue(json({ message: 'ruim' }, status));
      const erro = await new MercadoPagoGateway(config)
        .consultarPagamento('1')
        .catch((e: unknown) => e);
      expect(erro).toBeInstanceOf(GatewayDePagamentoError);
      expect(erro).toMatchObject({ status, retentavel });
      expect((erro as Error).message).toContain(String(status));
    },
  );

  it('falha de rede/timeout é erro retentável sem status', async () => {
    fetchSpy.mockRejectedValue(new Error('ECONNRESET'));
    await expect(
      new MercadoPagoGateway(config).consultarPagamento('1'),
    ).rejects.toMatchObject({ status: undefined, retentavel: true });
  });

  it('corpo que não é JSON é erro não retentável', async () => {
    fetchSpy.mockResolvedValue(new Response('<html>', { status: 200 }));
    await expect(
      new MercadoPagoGateway(config).consultarPagamento('1'),
    ).rejects.toMatchObject({ retentavel: false });
  });
});

describe('lerConfigMercadoPago', () => {
  it('lê o ambiente com defaults', () => {
    expect(lerConfigMercadoPago({})).toEqual({
      accessToken: '',
      notificationUrl: undefined,
      sandbox: false,
      timeoutMs: 10_000,
    });
    expect(
      lerConfigMercadoPago({
        MERCADO_PAGO_ACCESS_TOKEN: 't',
        MERCADO_PAGO_NOTIFICATION_URL: 'https://x',
        MERCADO_PAGO_SANDBOX: 'true',
        MERCADO_PAGO_TIMEOUT_MS: '2000',
      }),
    ).toEqual({
      accessToken: 't',
      notificationUrl: 'https://x',
      sandbox: true,
      timeoutMs: 2000,
    });
  });
});

describe('FakeGatewayDePagamento', () => {
  it('cobra, aprova e rejeita em memória', async () => {
    const fake = new FakeGatewayDePagamento();
    const { linkPagamento } = await fake.criarCobranca(entrada);
    expect(linkPagamento).toContain('pag-1');

    const aprovado = await fake.consultarPagamento(fake.aprovar('pag-1'));
    expect(aprovado).toMatchObject({
      status: 'approved',
      externalReference: 'pag-1',
      valorCentavos: 20050,
    });
    const rejeitado = await fake.consultarPagamento(fake.rejeitar('pag-1'));
    expect(rejeitado.status).toBe('rejected');
  });

  it('consultar pagamento inexistente é erro 404', async () => {
    await expect(
      new FakeGatewayDePagamento().consultarPagamento('x'),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('MercadoPagoGateway.estornar', () => {
  afterEach(() => jest.restoreAllMocks());

  it('POST /v1/payments/{id}/refunds sem corpo, com X-Idempotency-Key', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(json({ id: 77, amount: 200.5 }, 201));
    const r = await new MercadoPagoGateway(config).estornar('123', {
      idempotencyKey: 'estorno-pag-1',
    });

    expect(r).toEqual({ id: '77', valorCentavos: 20050 });
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(url).toBe('https://api.mercadopago.com/v1/payments/123/refunds');
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect(headers['X-Idempotency-Key']).toBe('estorno-pag-1');
    expect(headers.Authorization).toBe('Bearer TOKEN-DE-TESTE');
    expect(headers['Content-Type']).toBeUndefined();
  });

  it('5xx é retentável e 4xx não', async () => {
    const spy = jest.spyOn(global, 'fetch');
    const gateway = new MercadoPagoGateway(config);
    spy.mockResolvedValueOnce(json({}, 502));
    await expect(
      gateway.estornar('1', { idempotencyKey: 'k' }),
    ).rejects.toMatchObject({ retentavel: true });
    spy.mockResolvedValueOnce(json({}, 400));
    await expect(
      gateway.estornar('1', { idempotencyKey: 'k' }),
    ).rejects.toMatchObject({ retentavel: false });
  });
});

describe('FakeGatewayDePagamento.estornar', () => {
  it('estorna o valor do pagamento e é idempotente pela chave', async () => {
    const fake = new FakeGatewayDePagamento();
    await fake.criarCobranca(entrada);
    const mpId = fake.aprovar('pag-1');
    const a = await fake.estornar(mpId, { idempotencyKey: 'k1' });
    const b = await fake.estornar(mpId, { idempotencyKey: 'k1' });
    expect(a).toEqual(b);
    expect(a.valorCentavos).toBe(20050);
    expect(fake.chamadasDeEstorno).toBe(2);
  });

  it('modo de falha: falha N vezes e depois funciona', async () => {
    const fake = new FakeGatewayDePagamento();
    await fake.criarCobranca(entrada);
    const mpId = fake.aprovar('pag-1');
    fake.programarFalhaDeEstorno(
      new GatewayDePagamentoError('x', 503, true),
      1,
    );
    await expect(
      fake.estornar(mpId, { idempotencyKey: 'k' }),
    ).rejects.toBeInstanceOf(GatewayDePagamentoError);
    await expect(
      fake.estornar(mpId, { idempotencyKey: 'k' }),
    ).resolves.toBeDefined();
  });
});
