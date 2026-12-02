import { COMANDOS, FILAS, RESPOSTAS } from '../../../contracts/mensagens';
import {
  OrcamentoNaoAprovadoError,
  OrcamentoNaoEncontradoError,
  PagamentoVigenteExistenteError,
} from '../../domain/pagamento.errors';
import { GatewayDePagamentoError } from '../ports/gateway-de-pagamento';
import {
  criarAmbientePagamento,
  novoPagamento,
  pagamentoComStatus,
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

  it('erro do MP propaga: fica um PENDENTE sem link e nenhuma resposta', async () => {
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
    const pendente = await env.pagamentos.buscarVigentePorOrcamentoId(
      orcamento.id,
    );
    expect(pendente?.status).toBe('PENDENTE');
    expect(pendente?.linkPagamento).toBeUndefined();
  });

  it('repetido depois de falha do MP reaproveita o PENDENTE sem link e cria a preferência', async () => {
    const env = criarAmbientePagamento();
    const orcamento = await env.orcamentoAprovado();
    const entrada = {
      osId: orcamento.osId,
      orcamentoId: orcamento.id,
      ...saga,
    };
    jest
      .spyOn(env.gateway, 'criarCobranca')
      .mockRejectedValueOnce(new GatewayDePagamentoError('fora', 503, true));
    await expect(env.cobrar.executar(entrada)).rejects.toBeInstanceOf(
      GatewayDePagamentoError,
    );
    const pendente = await env.pagamentos.buscarVigentePorOrcamentoId(
      orcamento.id,
    );

    const { pagamento, criado } = await env.cobrar.executar(entrada);
    expect(criado).toBe(false);
    expect(pagamento.id).toBe(pendente?.id);
    expect(pagamento.linkPagamento).toContain(pagamento.id);
    // a chave de idempotência (pagamentoId) é a mesma nas duas tentativas
    expect(env.gateway.criarCobranca).toHaveBeenCalledTimes(2);
    expect(
      (env.gateway.criarCobranca as jest.Mock).mock.calls.map(
        (c: [{ pagamentoId: string }]) => c[0].pagamentoId,
      ),
    ).toEqual([pendente?.id, pendente?.id]);
    expect(await respostas(env.outbox)).toHaveLength(1);
  });

  it('corrida na unicidade: devolve o vigente que ganhou, sem chamar o MP', async () => {
    const env = criarAmbientePagamento();
    const orcamento = await env.orcamentoAprovado();
    const vencedor = novoPagamento({
      orcamentoId: orcamento.id,
      osId: orcamento.osId,
      linkPagamento: 'https://mp.test/vencedor',
    });
    // 1ª leitura não vê o vigente; a gravação bate no índice único.
    jest
      .spyOn(env.pagamentos, 'buscarVigentePorOrcamentoId')
      .mockResolvedValueOnce(null);
    await env.pagamentos.salvar(vencedor);

    const { pagamento, criado } = await env.cobrar.executar({
      osId: orcamento.osId,
      orcamentoId: orcamento.id,
      ...saga,
    });
    expect(criado).toBe(false);
    expect(pagamento.id).toBe(vencedor.id);
    expect(env.gateway.cobrancas.size).toBe(0);
    const [resposta] = await respostas(env.outbox);
    expect(resposta.payload).toMatchObject({
      pagamentoId: vencedor.id,
      linkPagamento: 'https://mp.test/vencedor',
    });
  });

  it('outro erro na gravação do PENDENTE propaga sem nova tentativa', async () => {
    const env = criarAmbientePagamento();
    const orcamento = await env.orcamentoAprovado();
    jest.spyOn(env.pagamentos, 'salvar').mockRejectedValue(new Error('banco'));
    await expect(
      env.cobrar.executar({
        osId: orcamento.osId,
        orcamentoId: orcamento.id,
        ...saga,
      }),
    ).rejects.toThrow('banco');
    expect(env.pagamentos.salvar).toHaveBeenCalledTimes(1);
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

  it('approved tardio: RECUSADO vira PAGO e publica pagamento-confirmado', async () => {
    const { env, pagamento } = await cobrado();
    await env.webhook.executar(env.gateway.rejeitar(pagamento.id));
    await env.outbox.markPublished(
      (await env.outbox.pullPending(10))[0].envelope.messageId,
    );

    const mpId = env.gateway.aprovar(pagamento.id);
    expect(await env.webhook.executar(mpId)).toBe('confirmado');
    const salvo = await env.pagamentos.buscarPorId(pagamento.id);
    expect(salvo?.status).toBe('PAGO');
    expect(salvo?.mercadoPagoPaymentId).toBe(mpId);
    const [resposta] = await respostas(env.outbox);
    expect(resposta).toMatchObject({
      type: RESPOSTAS.pagamentoConfirmado,
      sagaId: 'saga-x',
      payload: { pagamentoId: pagamento.id, mercadoPagoPaymentId: mpId },
    });
  });

  it('rejected depois de pago não desfaz o pagamento', async () => {
    const { env, pagamento } = await cobrado();
    await env.webhook.executar(env.gateway.aprovar(pagamento.id));
    expect(await env.webhook.executar(env.gateway.rejeitar(pagamento.id))).toBe(
      'ja-processado',
    );
    expect((await env.pagamentos.buscarPorId(pagamento.id))?.status).toBe(
      'PAGO',
    );
  });

  it('approved tardio com outro pagamento vigente no orçamento: não confirma', async () => {
    const { env, pagamento, orcamento } = await cobrado();
    await env.webhook.executar(env.gateway.rejeitar(pagamento.id));
    await env.outbox.markPublished(
      (await env.outbox.pullPending(10))[0].envelope.messageId,
    );
    const nova = await env.cobrar.executar({
      osId: orcamento.osId,
      orcamentoId: orcamento.id,
      ...saga,
    });
    expect(nova.criado).toBe(true);
    await env.outbox.markPublished(
      (await env.outbox.pullPending(10))[0].envelope.messageId,
    );

    const mpId = env.gateway.aprovar(pagamento.id);
    expect(await env.webhook.executar(mpId)).toBe('conflito-vigente');
    expect((await env.pagamentos.buscarPorId(pagamento.id))?.status).toBe(
      'RECUSADO',
    );
    expect(await respostas(env.outbox)).toHaveLength(0);
  });

  it('approved em pagamento CANCELADO: PAGO, estorno enfileirado na própria fila e sem pagamento-confirmado', async () => {
    const { env, pagamento } = await cobrado();
    await env.pagamentos.salvar(
      pagamentoComStatus('CANCELADO', {
        id: pagamento.id,
        osId: pagamento.osId,
        orcamentoId: pagamento.orcamentoId,
        sagaId: 'saga-x',
        correlationId: 'corr-x',
      }),
    );
    const mpId = env.gateway.aprovar(pagamento.id);
    expect(await env.webhook.executar(mpId)).toBe('estorno-solicitado');

    const salvo = await env.pagamentos.buscarPorId(pagamento.id);
    expect(salvo?.status).toBe('PAGO');
    expect(salvo?.mercadoPagoPaymentId).toBe(mpId);
    const pendentes = await env.outbox.pullPending(10);
    expect(pendentes).toHaveLength(1);
    expect(pendentes[0].destination).toBe(FILAS.comandos);
    expect(pendentes[0].envelope).toMatchObject({
      type: COMANDOS.estornarPagamento,
      sagaId: 'saga-x',
      correlationId: 'corr-x',
      payload: {
        osId: pagamento.osId,
        motivo: 'pagamento recebido após cancelamento',
      },
    });
    expect(
      pendentes.some((m) => m.envelope.type === RESPOSTAS.pagamentoConfirmado),
    ).toBe(false);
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

  it('recusa um segundo pagamento vigente do mesmo orçamento (índice parcial)', async () => {
    const { pagamentos } = criarAmbientePagamento();
    await pagamentos.salvar(novoPagamento());
    await expect(pagamentos.salvar(novoPagamento())).rejects.toBeInstanceOf(
      PagamentoVigenteExistenteError,
    );
    // outro orçamento, ou o anterior já recusado, não conflita
    await pagamentos.salvar(novoPagamento({ orcamentoId: 'orc-2' }));
    const recusado = pagamentoComStatus('RECUSADO', { orcamentoId: 'orc-1' });
    await pagamentos.salvar(recusado);
    // e regravar o próprio vigente também é permitido
    const vigente = await pagamentos.buscarVigentePorOrcamentoId('orc-1');
    await pagamentos.salvar(vigente!);
    // mas reativar o recusado (tardio) com outro vigente presente conflita
    recusado.confirmar('1');
    await expect(pagamentos.salvar(recusado)).rejects.toBeInstanceOf(
      PagamentoVigenteExistenteError,
    );
  });
});
