import type { PrismaService } from '../../../prisma/prisma.service';
import { createEnvelope } from '../../message-envelope';
import { PrismaOutboxStore } from './prisma-outbox.store';
import { PrismaProcessedMessageStore } from './prisma-processed-message.store';

function setup() {
  const client = {
    outboxMessage: {
      create: jest.fn().mockResolvedValue(undefined),
      findMany: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    $queryRaw: jest.fn(),
    processedMessage: {
      findUnique: jest.fn(),
      upsert: jest.fn().mockResolvedValue(undefined),
    },
  };
  return { client, prisma: { client } as unknown as PrismaService };
}

describe('PrismaOutboxStore', () => {
  it('add grava o envelope como JSON', async () => {
    const { prisma, client } = setup();
    const env = createEnvelope(
      't',
      { a: 1 },
      { sagaId: 's', correlationId: 'c' },
    );
    await new PrismaOutboxStore(prisma).add('orchestrator.replies', env);
    expect(client.outboxMessage.create).toHaveBeenCalledWith({
      data: {
        messageId: env.messageId,
        destination: 'orchestrator.replies',
        envelope: env,
      },
    });
  });

  it('pullPending reivindica o lote com FOR UPDATE SKIP LOCKED e devolve na ordem de inserção', async () => {
    const { prisma, client } = setup();
    const env1 = createEnvelope('t', {}, { sagaId: 's', correlationId: 'c' });
    const env2 = createEnvelope('u', {}, { sagaId: 's', correlationId: 'c' });
    // RETURNING não garante ordem: o store reordena por id.
    client.$queryRaw.mockResolvedValue([
      { id: 2, destination: 'd2', envelope: env2 },
      { id: 1, destination: 'd1', envelope: env1 },
    ]);
    const lista = await new PrismaOutboxStore(prisma).pullPending(10);
    expect(lista).toEqual([
      { destination: 'd1', envelope: env1 },
      { destination: 'd2', envelope: env2 },
    ]);
    const [strings, limit] = client.$queryRaw.mock.calls[0] as [
      string[],
      number,
    ];
    const sql = strings.join('?');
    expect(sql).toContain('FOR UPDATE SKIP LOCKED');
    expect(sql).toContain('"publicado_em" IS NULL');
    expect(sql).toContain('"bloqueado_ate"');
    expect(sql).toContain('ORDER BY "id" ASC');
    expect(limit).toBe(10);
  });

  it('markPublished marca publicadoEm', async () => {
    const { prisma, client } = setup();
    await new PrismaOutboxStore(prisma).markPublished('m1');
    const arg = client.outboxMessage.updateMany.mock.calls[0][0];
    expect(arg.where).toEqual({ messageId: 'm1', publicadoEm: null });
    expect(arg.data.publicadoEm).toBeInstanceOf(Date);
    expect(arg.data.bloqueadoAte).toBeNull();
  });
});

describe('PrismaProcessedMessageStore', () => {
  it('has consulta por messageId', async () => {
    const { prisma, client } = setup();
    const store = new PrismaProcessedMessageStore(prisma);
    client.processedMessage.findUnique
      .mockResolvedValueOnce({ messageId: 'a' })
      .mockResolvedValueOnce(null);
    await expect(store.has('a')).resolves.toBe(true);
    await expect(store.has('b')).resolves.toBe(false);
  });

  it('markProcessed é um upsert (idempotente)', async () => {
    const { prisma, client } = setup();
    await new PrismaProcessedMessageStore(prisma).markProcessed('a');
    expect(client.processedMessage.upsert).toHaveBeenCalledWith({
      where: { messageId: 'a' },
      create: { messageId: 'a' },
      update: {},
    });
  });
});
