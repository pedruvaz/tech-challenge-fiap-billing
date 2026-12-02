import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { COMANDOS, FILAS, RESPOSTAS } from '../src/contracts/mensagens';
import { InMemoryMessageBus } from '../src/messaging/adapters/in-memory/in-memory-message-bus';
import { ProcessedMessageStore } from '../src/messaging/idempotency/processed-message.store';
import { MessageDispatcher } from '../src/messaging/message-dispatcher';
import { createEnvelope } from '../src/messaging/message-envelope';
import { OutboxRelay } from '../src/messaging/outbox/outbox-relay';
import { OrcamentoRepository } from '../src/orcamento/domain/orcamento.repository';
import {
  GatewayDePagamento,
  GatewayDePagamentoError,
} from '../src/pagamento/application/ports/gateway-de-pagamento';
import { EstornoRepository } from '../src/pagamento/domain/estorno.repository';
import { Pagamento } from '../src/pagamento/domain/pagamento.entity';
import { PagamentoRepository } from '../src/pagamento/domain/pagamento.repository';
import { FakeGatewayDePagamento } from '../src/pagamento/infrastructure/gateway/fake-gateway-de-pagamento';
import { calcularAssinatura } from '../src/pagamento/presentation/http/assinatura-mercado-pago';

const SECRET = 'segredo-e2e';

const itens = [
  {
    tipo: 'SERVICO',
    referenciaId: 's-1',
    descricao: 'Troca de óleo',
    quantidade: 1,
    precoUnitarioCentavos: 15000,
  },
  {
    tipo: 'PECA',
    referenciaId: 'p-1',
    descricao: 'Filtro',
    quantidade: 2,
    precoUnitarioCentavos: 2500,
  },
];

describe('pagamento (e2e, driver memory, gateway fake, sem banco)', () => {
  let app: INestApplication<App>;
  let bus: InMemoryMessageBus;
  let relay: OutboxRelay;
  let orcamentos: OrcamentoRepository;
  let pagamentos: PagamentoRepository;
  let estornos: EstornoRepository;
  let gateway: FakeGatewayDePagamento;
  let seq = 0;

  beforeAll(async () => {
    process.env.MESSAGING_DRIVER = 'memory';
    process.env.OUTBOX_POLL_INTERVAL_MS = '60000';
    process.env.LOG_LEVEL = 'silent';
    process.env.MERCADO_PAGO_WEBHOOK_SECRET = SECRET;
    delete process.env.DATABASE_URL;
    delete process.env.RESEND_API_KEY;
    delete process.env.MERCADO_PAGO_ACCESS_TOKEN;
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    bus = app.get(InMemoryMessageBus);
    relay = app.get(OutboxRelay);
    orcamentos = app.get(OrcamentoRepository);
    pagamentos = app.get(PagamentoRepository);
    estornos = app.get(EstornoRepository);
    gateway = app.get<FakeGatewayDePagamento>(GatewayDePagamento);
  });

  afterAll(async () => {
    await app.close();
  });

  async function enviar(type: string, payload: unknown, messageId?: string) {
    const sagaId = `saga-pag-${++seq}`;
    const envelope = createEnvelope(type, payload, {
      sagaId,
      correlationId: sagaId,
    });
    if (messageId) envelope.messageId = messageId;
    await bus.publish(FILAS.comandos, envelope);
    await relay.flush();
    return envelope;
  }

  function respostasDa(sagaId: string, tipo?: string) {
    return bus.published
      .filter((m) => m.destination === FILAS.respostas)
      .map((m) => m.envelope)
      .filter((e) => e.sagaId === sagaId && (!tipo || e.type === tipo));
  }

  async function gerarOrcamento(aprovar: boolean) {
    const osId = `os-pag-${++seq}`;
    const cmd = await enviar(COMANDOS.gerarOrcamento, {
      osId,
      cliente: { nome: 'Maria', email: 'maria@example.com' },
      itens,
    });
    const [gerado] = respostasDa(cmd.sagaId, RESPOSTAS.orcamentoGerado);
    const orcamentoId = (gerado.payload as { orcamentoId: string }).orcamentoId;
    const orcamento = (await orcamentos.buscarPorId(orcamentoId))!;
    if (aprovar) {
      await request(app.getHttpServer())
        .post('/aprovacao/processar')
        .query({ token: orcamento.tokenAprovacao, acao: 'aprovar' })
        .expect(200);
      await relay.flush();
    }
    return { osId, orcamentoId };
  }

  async function cobrar() {
    const { osId, orcamentoId } = await gerarOrcamento(true);
    const cmd = await enviar(COMANDOS.cobrar, { osId, orcamentoId });
    const [criada] = respostasDa(cmd.sagaId, RESPOSTAS.cobrancaCriada);
    const pagamentoId = (criada.payload as { pagamentoId: string }).pagamentoId;
    return { osId, orcamentoId, cmd, criada, pagamentoId };
  }

  function webhook(
    mpId: string,
    over: { assinatura?: string; type?: string; requestId?: string } = {},
  ) {
    const requestId = over.requestId ?? `req-${++seq}`;
    const ts = String(Date.now());
    const v1 = calcularAssinatura({
      dataId: mpId,
      xRequestId: requestId,
      ts,
      secret: SECRET,
    });
    return request(app.getHttpServer())
      .post('/webhooks/mercado-pago')
      .query({ 'data.id': mpId, type: over.type ?? 'payment' })
      .set('x-request-id', requestId)
      .set('x-signature', over.assinatura ?? `ts=${ts},v1=${v1}`)
      .send({ type: over.type ?? 'payment', data: { id: mpId } });
  }

  it('billing.cobrar resulta em billing.cobranca-criada', async () => {
    const { osId, orcamentoId, cmd, criada, pagamentoId } = await cobrar();
    expect(criada.correlationId).toBe(cmd.correlationId);
    expect(criada.payload).toMatchObject({
      pagamentoId,
      osId,
      orcamentoId,
      valorCentavos: 20000,
    });
    expect(
      (criada.payload as { linkPagamento: string }).linkPagamento,
    ).toContain(pagamentoId);
    expect((await pagamentos.buscarPorId(pagamentoId))?.status).toBe(
      'PENDENTE',
    );
  });

  it('cobrar repetido devolve o mesmo pagamento sem chamar o MP de novo', async () => {
    const { osId, orcamentoId, pagamentoId } = await cobrar();
    const antes = gateway.cobrancas.size;
    const outra = await enviar(COMANDOS.cobrar, { osId, orcamentoId });
    const [resp] = respostasDa(outra.sagaId, RESPOSTAS.cobrancaCriada);
    expect((resp.payload as { pagamentoId: string }).pagamentoId).toBe(
      pagamentoId,
    );
    expect(gateway.cobrancas.size).toBe(antes);
  });

  it('webhook assinado (approved) resulta em billing.pagamento-confirmado', async () => {
    const { pagamentoId, cmd, orcamentoId, osId } = await cobrar();
    const mpId = gateway.aprovar(pagamentoId);

    const res = await webhook(mpId).expect(200);
    expect(res.body).toEqual({ resultado: 'confirmado' });
    await relay.flush();

    const [resp] = respostasDa(cmd.sagaId, RESPOSTAS.pagamentoConfirmado);
    expect(resp.payload).toEqual({
      pagamentoId,
      osId,
      orcamentoId,
      valorCentavos: 20000,
      mercadoPagoPaymentId: mpId,
    });
    expect((await pagamentos.buscarPorId(pagamentoId))?.status).toBe('PAGO');
  });

  it('o mesmo webhook duas vezes gera uma resposta só', async () => {
    const { pagamentoId, cmd } = await cobrar();
    const mpId = gateway.aprovar(pagamentoId);
    await webhook(mpId).expect(200);
    const segunda = await webhook(mpId).expect(200);
    expect(segunda.body).toEqual({ resultado: 'ja-processado' });
    await relay.flush();
    expect(respostasDa(cmd.sagaId, RESPOSTAS.pagamentoConfirmado)).toHaveLength(
      1,
    );
  });

  it('webhook assinado (rejected) resulta em billing.pagamento-recusado', async () => {
    const { pagamentoId, cmd } = await cobrar();
    await webhook(gateway.rejeitar(pagamentoId)).expect(200);
    await relay.flush();
    const [resp] = respostasDa(cmd.sagaId, RESPOSTAS.pagamentoRecusado);
    expect(resp.payload).toMatchObject({ pagamentoId });
    expect((await pagamentos.buscarPorId(pagamentoId))?.status).toBe(
      'RECUSADO',
    );
  });

  it('approved tardio depois de rejected: PAGO e billing.pagamento-confirmado', async () => {
    const { pagamentoId, cmd } = await cobrar();
    await webhook(gateway.rejeitar(pagamentoId)).expect(200);
    const mpId = gateway.aprovar(pagamentoId);
    const res = await webhook(mpId).expect(200);
    expect(res.body).toEqual({ resultado: 'confirmado' });
    await relay.flush();

    expect(respostasDa(cmd.sagaId, RESPOSTAS.pagamentoRecusado)).toHaveLength(
      1,
    );
    const [resp] = respostasDa(cmd.sagaId, RESPOSTAS.pagamentoConfirmado);
    expect(resp.payload).toMatchObject({
      pagamentoId,
      mercadoPagoPaymentId: mpId,
    });
    expect((await pagamentos.buscarPorId(pagamentoId))?.status).toBe('PAGO');
  });

  it('approved em pagamento CANCELADO: PAGO e billing.estornar-pagamento na própria fila, estorno e sem confirmado', async () => {
    const { pagamentoId, cmd, osId } = await cobrar();
    const atual = (await pagamentos.buscarPorId(pagamentoId))!;
    await pagamentos.salvar(
      Pagamento.reconstituir({
        id: atual.id,
        osId: atual.osId,
        orcamentoId: atual.orcamentoId,
        valorCentavos: atual.valorCentavos,
        status: 'CANCELADO',
        linkPagamento: atual.linkPagamento,
        sagaId: atual.sagaId,
        correlationId: atual.correlationId,
        criadoEm: atual.criadoEm,
        atualizadoEm: atual.atualizadoEm,
      }),
    );
    const mpId = gateway.aprovar(pagamentoId);
    const res = await webhook(mpId).expect(200);
    expect(res.body).toEqual({ resultado: 'estorno-solicitado' });
    await relay.flush();

    const pagamento = (await pagamentos.buscarPorId(pagamentoId))!;
    // Já passou por PAGO e o estorno consumido da própria fila o levou adiante.
    expect(pagamento.mercadoPagoPaymentId).toBe(mpId);
    const estornos = bus.published.filter(
      (m) =>
        m.destination === FILAS.comandos &&
        m.envelope.type === COMANDOS.estornarPagamento &&
        m.envelope.sagaId === cmd.sagaId,
    );
    expect(estornos).toHaveLength(1);
    expect(estornos[0].envelope.correlationId).toBe(cmd.correlationId);
    expect(estornos[0].envelope.payload).toEqual({
      osId,
      motivo: 'pagamento recebido após cancelamento',
    });
    // O comando volta pela fila de entrada e o handler do estorno o consome.
    await relay.flush();
    expect((await pagamentos.buscarPorId(pagamentoId))?.status).toBe(
      'ESTORNADO',
    );
    const [estornado] = respostasDa(cmd.sagaId, RESPOSTAS.pagamentoEstornado);
    expect(estornado.payload).toMatchObject({
      pagamentoId,
      osId,
      valorEstornadoCentavos: 20000,
    });
    expect(respostasDa(cmd.sagaId, RESPOSTAS.pagamentoConfirmado)).toHaveLength(
      0,
    );
  });

  it('assinatura inválida ou ausente: 401 e nada muda', async () => {
    const { pagamentoId, cmd } = await cobrar();
    const mpId = gateway.aprovar(pagamentoId);
    await webhook(mpId, { assinatura: 'ts=1,v1=deadbeef' }).expect(401);
    await request(app.getHttpServer())
      .post('/webhooks/mercado-pago')
      .query({ 'data.id': mpId, type: 'payment' })
      .send({})
      .expect(401);
    await relay.flush();
    expect(respostasDa(cmd.sagaId, RESPOSTAS.pagamentoConfirmado)).toHaveLength(
      0,
    );
    expect((await pagamentos.buscarPorId(pagamentoId))?.status).toBe(
      'PENDENTE',
    );
  });

  it('webhook de outro tipo, de pagamento desconhecido ou com erro do MP', async () => {
    await webhook('123', { type: 'merchant_order' }).expect(200);
    const desconhecido = gateway.aprovar('pagamento-que-nao-existe');
    const res = await webhook(desconhecido).expect(200);
    expect(res.body).toEqual({ resultado: 'desconhecido' });
    await webhook('id-que-o-mp-nao-conhece').expect(500);
  });

  it('billing.cobrar de orçamento não aprovado resulta em billing.cobranca-falhou', async () => {
    const { osId, orcamentoId } = await gerarOrcamento(false);
    const cmd = await enviar(COMANDOS.cobrar, { osId, orcamentoId });
    const [resp] = respostasDa(cmd.sagaId, RESPOSTAS.cobrancaFalhou);
    expect(resp.payload).toMatchObject({ osId, orcamentoId });
    expect((resp.payload as { motivo: string }).motivo).toContain('APROVADO');
    expect(respostasDa(cmd.sagaId, RESPOSTAS.cobrancaCriada)).toHaveLength(0);
  });

  it('billing.cobrar de orçamento inexistente resulta em billing.cobranca-falhou', async () => {
    const cmd = await enviar(COMANDOS.cobrar, {
      osId: 'os-x',
      orcamentoId: 'nao-existe',
    });
    expect(respostasDa(cmd.sagaId, RESPOSTAS.cobrancaFalhou)).toHaveLength(1);
  });

  it('comando repetido (mesmo messageId) não duplica o pagamento nem a resposta', async () => {
    const { osId, orcamentoId } = await gerarOrcamento(true);
    const primeiro = await enviar(
      COMANDOS.cobrar,
      { osId, orcamentoId },
      'msg-cobrar-fixa',
    );
    await bus.publish(FILAS.comandos, primeiro);
    await relay.flush();
    expect(respostasDa(primeiro.sagaId, RESPOSTAS.cobrancaCriada)).toHaveLength(
      1,
    );
  });

  describe('billing.estornar-pagamento', () => {
    async function pago() {
      const base = await cobrar();
      const mpId = gateway.aprovar(base.pagamentoId);
      await webhook(mpId).expect(200);
      await relay.flush();
      return base;
    }

    it('estorna um pagamento pago e responde billing.pagamento-estornado', async () => {
      const { osId, pagamentoId } = await pago();
      const cmd = await enviar(COMANDOS.estornarPagamento, {
        osId,
        motivo: 'saga abortada',
      });
      const [resp] = respostasDa(cmd.sagaId, RESPOSTAS.pagamentoEstornado);
      const estorno = await estornos.buscarPorPagamentoId(pagamentoId);
      expect(resp.payload).toEqual({
        pagamentoId,
        osId,
        valorEstornadoCentavos: 20000,
        mercadoPagoRefundId: estorno?.mercadoPagoRefundId,
      });
      expect((await pagamentos.buscarPorId(pagamentoId))?.status).toBe(
        'ESTORNADO',
      );
    });

    it('estorno repetido não chama o MP de novo e responde com os mesmos dados', async () => {
      const { osId } = await pago();
      const primeiro = await enviar(COMANDOS.estornarPagamento, { osId });
      const chamadas = gateway.chamadasDeEstorno;
      const segundo = await enviar(COMANDOS.estornarPagamento, { osId });

      expect(gateway.chamadasDeEstorno).toBe(chamadas);
      const [a] = respostasDa(primeiro.sagaId, RESPOSTAS.pagamentoEstornado);
      const [b] = respostasDa(segundo.sagaId, RESPOSTAS.pagamentoEstornado);
      expect(b.payload).toEqual(a.payload);
    });

    it('MP falhando: o handler lança e a mensagem não é marcada como processada', async () => {
      const { osId, pagamentoId } = await pago();
      gateway.programarFalhaDeEstorno(
        new GatewayDePagamentoError('MP 400', 400, false),
      );
      const envelope = createEnvelope(
        COMANDOS.estornarPagamento,
        { osId },
        { sagaId: `saga-falha-${++seq}`, correlationId: 'c' },
      );
      const dispatcher = app.get(MessageDispatcher);
      const processadas = app.get(ProcessedMessageStore);

      await expect(dispatcher.dispatch(envelope)).rejects.toBeInstanceOf(
        GatewayDePagamentoError,
      );
      expect(await processadas.has(envelope.messageId)).toBe(false);
      expect((await pagamentos.buscarPorId(pagamentoId))?.status).toBe('PAGO');
      await relay.flush();
      expect(respostasDa(envelope.sagaId)).toHaveLength(0);

      // Entrega seguinte (redrive/retry do SQS) com o MP de volta: conclui.
      gateway.programarFalhaDeEstorno(
        new GatewayDePagamentoError('x', 503, true),
        0,
      );
      await dispatcher.dispatch(envelope);
      await relay.flush();
      expect(
        respostasDa(envelope.sagaId, RESPOSTAS.pagamentoEstornado),
      ).toHaveLength(1);
    });

    it('OS sem pagamento responde pagamento-estornado com valor 0', async () => {
      const cmd = await enviar(COMANDOS.estornarPagamento, {
        osId: 'os-sem-pagamento',
      });
      const [resp] = respostasDa(cmd.sagaId, RESPOSTAS.pagamentoEstornado);
      expect(resp.payload).toEqual({
        pagamentoId: null,
        osId: 'os-sem-pagamento',
        valorEstornadoCentavos: 0,
        mercadoPagoRefundId: null,
      });
    });

    it('OS com pagamento pendente: cancela e responde valor 0', async () => {
      const { osId, pagamentoId } = await cobrar();
      const cmd = await enviar(COMANDOS.estornarPagamento, { osId });
      const [resp] = respostasDa(cmd.sagaId, RESPOSTAS.pagamentoEstornado);
      expect(resp.payload).toMatchObject({
        pagamentoId,
        valorEstornadoCentavos: 0,
      });
      expect((await pagamentos.buscarPorId(pagamentoId))?.status).toBe(
        'CANCELADO',
      );
    });

    it('payload inválido responde billing.estorno-falhou', async () => {
      const cmd = await enviar(COMANDOS.estornarPagamento, {});
      expect(respostasDa(cmd.sagaId, RESPOSTAS.estornoFalhou)).toHaveLength(1);
    });
  });
});
