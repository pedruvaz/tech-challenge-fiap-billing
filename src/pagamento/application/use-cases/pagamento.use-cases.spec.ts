import { RESPOSTAS } from '../../../contracts/mensagens';
import {
  OrcamentoNaoAprovadoError,
  OrcamentoNaoEncontradoError,
} from '../../domain/pagamento.errors';
import { GatewayDePagamentoError } from '../ports/gateway-de-pagamento';
import {
  criarAmbientePagamento,
  novoPagamento,
  respostas,
  saga,
} from '../../testing/helpers';
import { novoOrcamento } from '../../../orcamento/testing/helpers';
import { decidirPeloStatus } from '../status-mercado-pago';

describe('CobrarUseCase', () => {
  it('cria Pagamento PENDENTE, cobra no MP e responde cobranca-criada', async () => {
    const env = criarAmbientePagamento();
    const orcamento = await env.orcamentoAprovado();
    const { pagamento, criado } = await env.cobrar.executar({
      osId: orcamento.osId,
      orcamentoId: orcamento.id,
      ...saga,
    });

    expect(criado).toBe(true);
    expect(pagamento.status).toBe('PENDENTE');
    expect(pagamento.valorCentavos).toBe(20000);
    expect(await env.pagamentos.buscarPorId(pagamento.id)).not.toBeNull();
    expect(env.gateway.cobrancas.get(pagamento.id)).toMatchObject({
      valorCentavos: 20000,
      emailPagador: 'maria@example.com',
    });
    const [resposta] = await respostas(env.outbox);
    expect(resposta).toMatchObject({
      type: RESPOSTAS.cobrancaCriada,
      sagaId: 'saga-1',
      correlationId: 'corr-1',
      payload: {
        pagamentoId: pagamento.id,
        osId: orcamento.osId,
        orcamentoId: orcamento.id,
        valorCentavos: 20000,
        linkPagamento: pagamento.linkPagamento,
      },
    });
  });

  it('repetido para o mesmo orçamento devolve o existente sem chamar o MP', async () => {
    const env = criarAmbientePagamento();
    const orcamento = await env.orcamentoAprovado();
    const entrada = {
      osId: orcamento.osId,
      orcamentoId: orcamento.id,
      ...saga,
    };
    const primeiro = await env.cobrar.executar(entrada);
    const segundo = await env.cobrar.executar(entrada);

    expect(segundo.criado).toBe(false);
    expect(segundo.pagamento.id).toBe(primeiro.pagamento.id);
    expect(env.gateway.cobrancas.size).toBe(1);
    expect(await respostas(env.outbox)).toHaveLength(2);
  });

  it('depois de pago, repetir também devolve o existente', async () => {
    const env = criarAmbientePagamento();
    const orcamento = await env.orcamentoAprovado();
    const { pagamento } = await env.cobrar.executar({
      osId: orcamento.osId,
      orcamentoId: orcamento.id,
      ...saga,
    });
    await env.webhook.executar(env.gateway.aprovar(pagamento.id));
    const outra = await env.cobrar.executar({
      osId: orcamento.osId,
      orcamentoId: orcamento.id,
      ...saga,
    });
    expect(outra.criado).toBe(false);
    expect(outra.pagamento.id).toBe(pagamento.id);
  });

  it('cobra de novo se o pagamento anterior foi recusado', async () => {
    const env = criarAmbientePagamento();
    const orcamento = await env.orcamentoAprovado();
    const entrada = {
      osId: orcamento.osId,
      orcamentoId: orcamento.id,
      ...saga,
    };
    const { pagamento } = await env.cobrar.executar(entrada);
    await env.webhook.executar(env.gateway.rejeitar(pagamento.id));
    const nova = await env.cobrar.executar(entrada);
    expect(nova.criado).toBe(true);
    expect(nova.pagamento.id).not.toBe(pagamento.id);
  });

  it('orçamento inexistente ou de outra OS: erro de domínio', async () => {
    const env = criarAmbientePagamento();
    const orcamento = await env.orcamentoAprovado();
    await expect(
      env.cobrar.executar({ osId: 'os-1', orcamentoId: 'nao-existe', ...saga }),
    ).rejects.toBeInstanceOf(OrcamentoNaoEncontradoError);
    await expect(
      env.cobrar.executar({
        osId: 'outra-os',
        orcamentoId: orcamento.id,
        ...saga,
      }),
    ).rejects.toBeInstanceOf(OrcamentoNaoEncontradoError);
  });

  it('orçamento não aprovado: erro de domínio e nada é cobrado', async () => {
    const env = criarAmbientePagamento();
    const pendente = novoOrcamento();
    await env.repo.salvar(pendente);
    await expect(
      env.cobrar.executar({
        osId: pendente.osId,
        orcamentoId: pendente.id,
        ...saga,
      }),
    ).rejects.toBeInstanceOf(OrcamentoNaoAprovadoError);
    expect(env.gateway.cobrancas.size).toBe(0);
    expect(await respostas(env.outbox)).toHaveLength(0);
  });

  it('erro do MP propaga e não grava nada', async () => {
    const env = criarAmbientePagamento();
    const orcamento = await env.orcamentoAprovado();
    jest
      .spyOn(env.gateway, 'criarCobranca')
      .mockRejectedValue(new GatewayDePagamentoError('fora', 503, true));
    await expect(
      env.cobrar.executar({
        osId: orcamento.osId,
        orcamentoId: orcamento.id,
        ...saga,
      }),
    ).rejects.toBeInstanceOf(GatewayDePagamentoError);
    expect(await respostas(env.outbox)).toHaveLength(0);
    expect(
      await env.pagamentos.buscarVigentePorOrcamentoId(orcamento.id),
    ).toBeNull();
  });
});

describe('ProcessarWebhookUseCase', () => {
  async function cobrado() {
    const env = criarAmbientePagamento();
    const orcamento = await env.orcamentoAprovado();
    const { pagamento } = await env.cobrar.executar({
      osId: orcamento.osId,
      orcamentoId: orcamento.id,
      sagaId: 'saga-x',
      correlationId: 'corr-x',
    });
    await env.outbox.markPublished(
      (await env.outbox.pullPending(10))[0].envelope.messageId,
    );
    return { env, orcamento, pagamento };
  }

  it('approved: PAGO + pagamento-confirmado na saga guardada', async () => {
    const { env, pagamento, orcamento } = await cobrado();
    const mpId = env.gateway.aprovar(pagamento.id);
    expect(await env.webhook.executar(mpId)).toBe('confirmado');

    const salvo = await env.pagamentos.buscarPorId(pagamento.id);
    expect(salvo?.status).toBe('PAGO');
    expect(salvo?.mercadoPagoPaymentId).toBe(mpId);
    const [resposta] = await respostas(env.outbox);
    expect(resposta).toMatchObject({
      type: RESPOSTAS.pagamentoConfirmado,
      sagaId: 'saga-x',
      correlationId: 'corr-x',
      payload: {
        pagamentoId: pagamento.id,
        osId: orcamento.osId,
        orcamentoId: orcamento.id,
        valorCentavos: 20000,
        mercadoPagoPaymentId: mpId,
      },
    });
  });

  it('rejected: RECUSADO + pagamento-recusado com motivo', async () => {
    const { env, pagamento } = await cobrado();
    expect(await env.webhook.executar(env.gateway.rejeitar(pagamento.id))).toBe(
      'recusado',
    );
    expect((await env.pagamentos.buscarPorId(pagamento.id))?.status).toBe(
      'RECUSADO',
    );
    const [resposta] = await respostas(env.outbox);
    expect(resposta.type).toBe(RESPOSTAS.pagamentoRecusado);
    expect(resposta.payload).toMatchObject({
      pagamentoId: pagamento.id,
      motivo: expect.stringContaining('rejected') as string,
    });
  });

  it('cancelled também recusa', async () => {
    const { env, pagamento } = await cobrado();
    const mpId = env.gateway.registrar(pagamento.id, 'cancelled');
    expect(await env.webhook.executar(mpId)).toBe('recusado');
  });

  it('o mesmo webhook duas vezes não grava nem publica de novo', async () => {
    const { env, pagamento } = await cobrado();
    const mpId = env.gateway.aprovar(pagamento.id);
    await env.webhook.executar(mpId);
    expect(await env.webhook.executar(mpId)).toBe('ja-processado');
    expect(await respostas(env.outbox)).toHaveLength(1);
  });

  it('status que não decide nada é ignorado', async () => {
    const { env, pagamento } = await cobrado();
    const mpId = env.gateway.registrar(pagamento.id, 'pending');
    expect(await env.webhook.executar(mpId)).toBe('ignorado');
    expect((await env.pagamentos.buscarPorId(pagamento.id))?.status).toBe(
      'PENDENTE',
    );
    expect(await respostas(env.outbox)).toHaveLength(0);
  });

  it('pagamento desconhecido (ou sem external_reference) responde sem erro', async () => {
    const env = criarAmbientePagamento();
    const mpId = env.gateway.aprovar('nao-existe');
    expect(await env.webhook.executar(mpId)).toBe('desconhecido');
    env.gateway.pagamentos.set('9', {
      id: '9',
      status: 'approved',
      externalReference: null,
      valorCentavos: 1,
    });
    expect(await env.webhook.executar('9')).toBe('desconhecido');
    expect(await respostas(env.outbox)).toHaveLength(0);
  });

  it('valor aprovado diferente do cobrado não confirma', async () => {
    const { env, pagamento } = await cobrado();
    const mpId = env.gateway.aprovar(pagamento.id);
    env.gateway.pagamentos.get(mpId)!.valorCentavos = 1;
    expect(await env.webhook.executar(mpId)).toBe('valor-divergente');
    expect((await env.pagamentos.buscarPorId(pagamento.id))?.status).toBe(
      'PENDENTE',
    );
  });

  it('erro do gateway propaga', async () => {
    const { env } = await cobrado();
    await expect(env.webhook.executar('inexistente')).rejects.toBeInstanceOf(
      GatewayDePagamentoError,
    );
  });
});

describe('decidirPeloStatus', () => {
  it.each([
    ['approved', 'PAGO'],
    ['rejected', 'RECUSADO'],
    ['cancelled', 'RECUSADO'],
    ['pending', null],
    ['in_process', null],
    ['refunded', null],
  ])('%s -> %s', (status, esperado) => {
    expect(decidirPeloStatus(status)).toBe(esperado);
  });
});

describe('repositório em memória', () => {
  it('guarda cópias e busca o vigente por orçamento', async () => {
    const { pagamentos } = criarAmbientePagamento();
    const p = novoPagamento();
    await pagamentos.salvar(p);
    p.confirmar('1');
    expect((await pagamentos.buscarPorId(p.id))?.status).toBe('PENDENTE');
    await pagamentos.salvar(p);
    expect(
      (await pagamentos.buscarVigentePorOrcamentoId('orc-1'))?.status,
    ).toBe('PAGO');
    expect(await pagamentos.buscarPorId('x')).toBeNull();
    expect(await pagamentos.buscarVigentePorOrcamentoId('outro')).toBeNull();
  });
});
