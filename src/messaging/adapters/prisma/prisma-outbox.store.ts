import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { MessageEnvelope } from '../../message-envelope';
import { OutboxStore, type OutboxRecord } from '../../outbox/outbox.store';

// Outbox no Postgres. `add` usa o cliente da transação em curso (UnitOfWork),
// então a resposta é gravada atomicamente com a escrita de domínio.
@Injectable()
export class PrismaOutboxStore extends OutboxStore {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async add(destination: string, envelope: MessageEnvelope): Promise<void> {
    await this.prisma.client.outboxMessage.create({
      data: {
        messageId: envelope.messageId,
        destination,
        envelope: envelope as unknown as Prisma.InputJsonValue,
      },
    });
  }

  async pullPending(limit: number): Promise<OutboxRecord[]> {
    const rows = await this.prisma.client.outboxMessage.findMany({
      where: { publicadoEm: null },
      orderBy: { id: 'asc' },
      take: limit,
    });
    return rows.map((row) => ({
      destination: row.destination,
      envelope: row.envelope as unknown as MessageEnvelope,
    }));
  }

  async markPublished(messageId: string): Promise<void> {
    await this.prisma.client.outboxMessage.updateMany({
      where: { messageId, publicadoEm: null },
      data: { publicadoEm: new Date() },
    });
  }
}
