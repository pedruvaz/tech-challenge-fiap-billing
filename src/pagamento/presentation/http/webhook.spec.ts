import {
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';
import { criarAmbientePagamento, saga } from '../../testing/helpers';
import {
  assinaturaValida,
  calcularAssinatura,
} from './assinatura-mercado-pago';
import { lerConfigWebhook, type WebhookConfig } from './webhook.config';
import { WebhookController } from './webhook.controller';

const SECRET = 'segredo-de-teste';

function assinar(dataId: string, requestId = 'req-1', ts = '1700000000') {
  const v1 = calcularAssinatura({
    dataId,
    xRequestId: requestId,
    ts,
    secret: SECRET,
  });
  return `ts=${ts},v1=${v1}`;
}

describe('assinaturaValida', () => {
  const base = { xRequestId: 'req-1', dataId: '123', secret: SECRET };

  it('aceita a assinatura correta', () => {
    expect(assinaturaValida({ ...base, xSignature: assinar('123') })).toBe(
      true,
    );
  });

  it('calcula com o manifesto do MP (id em minúsculas se alfanumérico)', () => {
    expect(
      calcularAssinatura({
        dataId: 'ABC123',
        xRequestId: 'r',
        ts: '9',
        secret: 's',
      }),
    ).toBe(
      calcularAssinatura({
        dataId: 'abc123',
        xRequestId: 'r',
        ts: '9',
        secret: 's',
      }),
    );
    expect(
      assinaturaValida({ ...base, dataId: 'ABC', xSignature: assinar('abc') }),
    ).toBe(true);
  });

  it.each([
    ['sem header', undefined],
    ['header vazio', ''],
    ['sem v1', 'ts=1700000000'],
    ['sem ts', 'v1=abc'],
    ['v1 errado', 'ts=1700000000,v1=' + 'a'.repeat(64)],
    ['v1 de tamanho diferente', 'ts=1700000000,v1=abc'],
    ['ts adulterado', assinar('123').replace('1700000000', '1700000001')],
  ])('recusa: %s', (_n, xSignature) => {
    expect(assinaturaValida({ ...base, xSignature })).toBe(false);
  });

  it('recusa sem x-request-id, sem data.id ou com outro secret', () => {
    const xSignature = assinar('123');
    expect(
      assinaturaValida({ ...base, xSignature, xRequestId: undefined }),
    ).toBe(false);
    expect(assinaturaValida({ ...base, xSignature, dataId: undefined })).toBe(
      false,
    );
    expect(assinaturaValida({ ...base, xSignature, secret: 'outro' })).toBe(
      false,
    );
    expect(assinaturaValida({ ...base, xSignature, dataId: '124' })).toBe(
      false,
    );
  });
});

describe('lerConfigWebhook', () => {
  it('detecta produção e o secret', () => {
    expect(lerConfigWebhook({})).toEqual({
      secret: undefined,
      producao: false,
    });
    expect(
      lerConfigWebhook({
        NODE_ENV: 'production',
        MERCADO_PAGO_WEBHOOK_SECRET: 's',
      }),
    ).toEqual({ secret: 's', producao: true });
  });
});

describe('WebhookController', () => {
  async function setup(
    config: WebhookConfig = { secret: SECRET, producao: true },
  ) {
    const env = criarAmbientePagamento();
    const orcamento = await env.orcamentoAprovado();
    const { pagamento } = await env.cobrar.executar({
      osId: orcamento.osId,
      orcamentoId: orcamento.id,
      ...saga,
    });
    return {
      ...env,
      pagamento,
      controller: new WebhookController(env.webhook, config),
    };
  }

  it('assinatura válida e type=payment: processa', async () => {
    const { controller, gateway, pagamento, pagamentos } = await setup();
    const mpId = gateway.aprovar(pagamento.id);
    const r = await controller.receber(
      assinar(mpId),
      'req-1',
      mpId,
      'payment',
      undefined,
    );
    expect(r).toEqual({ resultado: 'confirmado' });
    expect((await pagamentos.buscarPorId(pagamento.id))?.status).toBe('PAGO');
  });

  it('lê type e data.id do corpo quando não vêm na query', async () => {
    const { controller, gateway, pagamento } = await setup();
    const mpId = gateway.aprovar(pagamento.id);
    const r = await controller.receber(
      assinar(mpId),
      'req-1',
      undefined,
      undefined,
      {
        type: 'payment',
        data: { id: Number(mpId) },
      },
    );
    expect(r.resultado).toBe('confirmado');
  });

  it('assinatura inválida ou ausente: 401', async () => {
    const { controller, gateway, pagamento } = await setup();
    const mpId = gateway.aprovar(pagamento.id);
    await expect(
      controller.receber('ts=1,v1=00', 'req-1', mpId, 'payment', undefined),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      controller.receber(undefined, undefined, mpId, 'payment', undefined),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('outros tipos de evento: ignora sem consultar o MP', async () => {
    const { controller, gateway } = await setup();
    const consultar = jest.spyOn(gateway, 'consultarPagamento');
    const r = await controller.receber(
      assinar('77'),
      'req-1',
      '77',
      'merchant_order',
      undefined,
    );
    expect(r).toEqual({ resultado: 'ignorado' });
    expect(consultar).not.toHaveBeenCalled();
  });

  it('erro na consulta ao MP: 500 (o MP reenvia)', async () => {
    const { controller } = await setup();
    await expect(
      controller.receber(assinar('999'), 'req-1', '999', 'payment', undefined),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('sem secret em produção: recusa', async () => {
    const { controller } = await setup({ secret: undefined, producao: true });
    await expect(
      controller.receber(undefined, undefined, '1', 'payment', undefined),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('sem secret fora de produção: aceita sem validar', async () => {
    const { controller, gateway, pagamento } = await setup({
      secret: undefined,
      producao: false,
    });
    const mpId = gateway.rejeitar(pagamento.id);
    const r = await controller.receber(
      undefined,
      undefined,
      mpId,
      'payment',
      undefined,
    );
    expect(r).toEqual({ resultado: 'recusado' });
  });
});
