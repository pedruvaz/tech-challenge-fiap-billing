import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { COMANDOS, FILAS, RESPOSTAS } from '../src/contracts/mensagens';
import { InMemoryMessageBus } from '../src/messaging/adapters/in-memory/in-memory-message-bus';
import {
  createEnvelope,
  type MessageEnvelope,
} from '../src/messaging/message-envelope';
import { OutboxRelay } from '../src/messaging/outbox/outbox-relay';
import { OrcamentoRepository } from '../src/orcamento/domain/orcamento.repository';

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

describe('orcamento (e2e, driver memory, sem banco)', () => {
  let app: INestApplication<App>;
  let bus: InMemoryMessageBus;
  let relay: OutboxRelay;
  let repo: OrcamentoRepository;
  let seq = 0;

  beforeAll(async () => {
    process.env.MESSAGING_DRIVER = 'memory';
    process.env.OUTBOX_POLL_INTERVAL_MS = '60000'; // o teste dá flush à mão
    process.env.LOG_LEVEL = 'silent';
    delete process.env.DATABASE_URL;
    delete process.env.RESEND_API_KEY;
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
    repo = app.get(OrcamentoRepository);
  });

  afterAll(async () => {
    await app.close();
  });

  const novaOs = () => `os-${++seq}`;

  async function enviar(type: string, payload: unknown, messageId?: string) {
    const sagaId = `saga-${++seq}`;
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

  async function gerar(osId = novaOs()) {
    const cmd = await enviar(COMANDOS.gerarOrcamento, {
      osId,
      cliente: { nome: 'Maria', email: 'maria@example.com' },
      itens,
    });
    const [resposta] = respostasDa(cmd.sagaId, RESPOSTAS.orcamentoGerado);
    const orcamentoId = (resposta.payload as { orcamentoId: string })
      .orcamentoId;
    const orcamento = (await repo.buscarPorId(orcamentoId))!;
    return { cmd, resposta, orcamento, osId };
  }

  it('billing.gerar-orcamento resulta em billing.orcamento-gerado em orchestrator.replies', async () => {
    const { cmd, resposta, osId } = await gerar();
    expect(resposta.version).toBe(1);
    expect(resposta.correlationId).toBe(cmd.correlationId);
    expect(resposta.payload).toMatchObject({
      osId,
      valorTotalCentavos: 20000,
    });
    expect((resposta.payload as { itens: unknown[] }).itens).toHaveLength(2);
  });

  it('GET /orcamentos/:id e GET /orcamentos?osId= consultam sem expor o token', async () => {
    const { orcamento, osId } = await gerar();
    const um = await request(app.getHttpServer())
      .get(`/orcamentos/${orcamento.id}`)
      .expect(200);
    expect(um.body).toMatchObject({
      id: orcamento.id,
      osId,
      status: 'PENDENTE_APROVACAO',
      valorTotalCentavos: 20000,
    });
    expect(JSON.stringify(um.body)).not.toContain(orcamento.tokenAprovacao);

    const lista = await request(app.getHttpServer())
      .get('/orcamentos')
      .query({ osId })
      .expect(200);
    expect(lista.body).toHaveLength(1);

    await request(app.getHttpServer()).get('/orcamentos/nao-uuid').expect(400);
    await request(app.getHttpServer())
      .get('/orcamentos/6f1c1d0e-1d4e-4b3a-9a0e-0c3f6a4b1a11')
      .expect(404);
  });

  it('aprovação pelo link do cliente resulta em billing.orcamento-aprovado', async () => {
    const { orcamento, cmd } = await gerar();
    const token = orcamento.tokenAprovacao;

    const pagina = await request(app.getHttpServer())
      .get('/aprovacao/confirmar')
      .query({ token, acao: 'aprovar' })
      .expect(200);
    expect(pagina.text).toContain('R$');

    await request(app.getHttpServer())
      .post('/aprovacao/processar')
      .query({ token, acao: 'aprovar' })
      .expect(200);
    await relay.flush();

    const [resp] = respostasDa(cmd.sagaId, RESPOSTAS.orcamentoAprovado);
    expect(resp.payload).toEqual({
      orcamentoId: orcamento.id,
      osId: orcamento.osId,
      valorTotalCentavos: 20000,
    });

    // segunda tentativa: 409
    await request(app.getHttpServer())
      .post('/aprovacao/processar')
      .query({ token, acao: 'recusar' })
      .expect(409);
  });

  it('recusa pelo link resulta em billing.orcamento-recusado com o motivo', async () => {
    const { orcamento, cmd } = await gerar();
    await request(app.getHttpServer())
      .post('/aprovacao/processar')
      .query({ token: orcamento.tokenAprovacao, acao: 'recusar' })
      .type('form')
      .send({ motivo: 'Muito caro' })
      .expect(200);
    await relay.flush();

    const [resp] = respostasDa(cmd.sagaId, RESPOSTAS.orcamentoRecusado);
    expect(resp.payload).toMatchObject({
      orcamentoId: orcamento.id,
      motivo: 'Muito caro',
    });
  });

  it('token inválido responde 400 e ação inválida 400', async () => {
    await request(app.getHttpServer())
      .get('/aprovacao/confirmar')
      .query({ token: 'nada', acao: 'aprovar' })
      .expect(400);
    await request(app.getHttpServer())
      .get('/aprovacao/confirmar')
      .query({ token: 'nada', acao: 'talvez' })
      .expect(400);
  });

  it('billing.cancelar-orcamento resulta em billing.orcamento-cancelado (idempotente)', async () => {
    const { orcamento, osId } = await gerar();
    const cancelar = await enviar(COMANDOS.cancelarOrcamento, {
      osId,
      motivo: 'saga abortada',
    });
    const [resp] = respostasDa(cancelar.sagaId, RESPOSTAS.orcamentoCancelado);
    expect(resp.payload).toEqual({ orcamentoId: orcamento.id, osId });
    expect((await repo.buscarPorId(orcamento.id))?.status).toBe('CANCELADO');

    const outra = await enviar(COMANDOS.cancelarOrcamento, { osId });
    expect(
      respostasDa(outra.sagaId, RESPOSTAS.orcamentoCancelado),
    ).toHaveLength(1);
  });

  it('comando repetido (mesmo messageId) não duplica o orçamento nem a resposta', async () => {
    const osId = novaOs();
    const payload = {
      osId,
      cliente: { nome: 'Maria', email: 'maria@example.com' },
      itens,
    };
    const primeiro = await enviar(COMANDOS.gerarOrcamento, payload, 'msg-fixa');
    await bus.publish(FILAS.comandos, primeiro);
    await relay.flush();

    expect(await repo.listar({ osId })).toHaveLength(1);
    expect(
      respostasDa(primeiro.sagaId, RESPOSTAS.orcamentoGerado),
    ).toHaveLength(1);
  });

  it('gerar de novo para a mesma OS (outro messageId) devolve o mesmo orçamento', async () => {
    const { osId, orcamento } = await gerar();
    const outra = await enviar(COMANDOS.gerarOrcamento, {
      osId,
      cliente: { nome: 'Maria', email: 'maria@example.com' },
      itens,
    });
    const [resp] = respostasDa(outra.sagaId, RESPOSTAS.orcamentoGerado);
    expect((resp.payload as { orcamentoId: string }).orcamentoId).toBe(
      orcamento.id,
    );
    expect(await repo.listar({ osId })).toHaveLength(1);
  });

  it('payload inválido resulta em billing.orcamento-falhou (sem erro/DLQ)', async () => {
    const cmd = await enviar(COMANDOS.gerarOrcamento, {
      osId: 'os-invalida',
      cliente: { nome: 'Maria', email: 'nao-e-email' },
      itens: [],
    });
    const [resp] = respostasDa(cmd.sagaId, RESPOSTAS.orcamentoFalhou);
    const falha = resp as MessageEnvelope<{ osId: string; motivo: string }>;
    expect(falha.payload.osId).toBe('os-invalida');
    expect(falha.payload.motivo).toContain('Payload inválido');
  });

  it('GET /health/ready informa o driver', async () => {
    const res = await request(app.getHttpServer())
      .get('/health/ready')
      .expect(200);
    expect((res.body as { info: unknown }).info).toMatchObject({
      messaging: { driver: 'memory' },
    });
  });
});
