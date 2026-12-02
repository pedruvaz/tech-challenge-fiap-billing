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

  // Reivindica um lote com lease: o UPDATE ... WHERE id IN (SELECT ... FOR
  // UPDATE SKIP LOCKED) é atômico, então réplicas do relay nunca pegam as
  // mesmas linhas, e o lease (e não o lock de linha, que acabaria com a
  // transação) segura a mensagem enquanto ela é publicada. Se a réplica cair,
  // a mensagem volta a ser elegível quando o lease vence. `NOW() AT TIME ZONE
  // 'UTC'` porque as colunas são TIMESTAMP sem fuso, gravadas em UTC.
  async pullPending(limit: number): Promise<OutboxRecord[]> {
    const rows = await this.prisma.client.$queryRaw<
      { id: number; destination: string; envelope: unknown }[]
    >`UPDATE "outbox_message"
      SET "bloqueado_ate" = (NOW() AT TIME ZONE 'UTC') + INTERVAL '30 seconds'
      WHERE "id" IN (
        SELECT "id" FROM "outbox_message"
        WHERE "publicado_em" IS NULL
          AND ("bloqueado_ate" IS NULL OR "bloqueado_ate" < (NOW() AT TIME ZONE 'UTC'))
        ORDER BY "id" ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING "id", "destination", "envelope"`;
    return rows
      .sort((a, b) => a.id - b.id)
      .map((row) => ({
        destination: row.destination,
        envelope: row.envelope as MessageEnvelope,
      }));
  }

  async markPublished(messageId: string): Promise<void> {
    await this.prisma.client.outboxMessage.updateMany({
      where: { messageId, publicadoEm: null },
      data: { publicadoEm: new Date(), bloqueadoAte: null },
    });
  }
}
