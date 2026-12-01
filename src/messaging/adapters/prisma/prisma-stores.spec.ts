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

  it('pullPending devolve os pendentes na ordem de inserção', async () => {
    const { prisma, client } = setup();
    const env = createEnvelope('t', {}, { sagaId: 's', correlationId: 'c' });
    client.outboxMessage.findMany.mockResolvedValue([
      { destination: 'd', envelope: env },
    ]);
    const lista = await new PrismaOutboxStore(prisma).pullPending(10);
    expect(lista).toEqual([{ destination: 'd', envelope: env }]);
    expect(client.outboxMessage.findMany).toHaveBeenCalledWith({
      where: { publicadoEm: null },
      orderBy: { id: 'asc' },
      take: 10,
    });
  });

  it('markPublished marca publicadoEm', async () => {
    const { prisma, client } = setup();
    await new PrismaOutboxStore(prisma).markPublished('m1');
    const arg = client.outboxMessage.updateMany.mock.calls[0][0];
    expect(arg.where).toEqual({ messageId: 'm1', publicadoEm: null });
    expect(arg.data.publicadoEm).toBeInstanceOf(Date);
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
