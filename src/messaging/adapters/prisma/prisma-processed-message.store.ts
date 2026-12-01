import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { ProcessedMessageStore } from '../../idempotency/processed-message.store';

@Injectable()
export class PrismaProcessedMessageStore extends ProcessedMessageStore {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async has(messageId: string): Promise<boolean> {
    const row = await this.prisma.client.processedMessage.findUnique({
      where: { messageId },
      select: { messageId: true },
    });
    return row !== null;
  }

  async markProcessed(messageId: string): Promise<void> {
    await this.prisma.client.processedMessage.upsert({
      where: { messageId },
      create: { messageId },
      update: {},
    });
  }
}
