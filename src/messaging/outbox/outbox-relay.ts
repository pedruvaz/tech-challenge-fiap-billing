import { errorMessage } from '../error-message';
import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { MessagePublisher } from '../message-publisher';
import { OutboxStore } from './outbox.store';

const BATCH_SIZE = 50;

// Worker que drena o outbox: publica os pendentes e marca como publicados.
// Entrega at-least-once — se cair entre publicar e marcar, republica; o
// consumidor deduplica pelo messageId.
@Injectable()
export class OutboxRelay implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRelay.name);
  private readonly intervalMs = Number(
    process.env.OUTBOX_POLL_INTERVAL_MS ?? 1000,
  );
  private timer?: NodeJS.Timeout;
  // Fila de drenos: cada flush encadeia no anterior, então nunca há dois
  // `drain()` em paralelo (nem um `finally` zerando o estado do outro).
  private fila: Promise<void> = Promise.resolve();
  private emFila = 0;

  constructor(
    private readonly outbox: OutboxStore,
    private readonly publisher: MessagePublisher,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => {
      // Não empilha ticks se o dreno anterior ainda está rodando.
      if (this.emFila === 0) void this.flush();
    }, this.intervalMs);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.fila;
  }

  // Público para testes: drena o outbox agora.
  async flush(): Promise<void> {
    this.emFila++;
    const vez = this.fila.then(() => this.drain());
    // `drain` não lança (trata o erro), mas garante que a fila nunca rejeita.
    this.fila = vez
      .catch(() => undefined)
      .finally(() => {
        this.emFila--;
      });
    return vez;
  }

  private async drain(): Promise<void> {
    try {
      let batch = await this.outbox.pullPending(BATCH_SIZE);
      while (batch.length > 0) {
        for (const { destination, envelope } of batch) {
          await this.publisher.publish(destination, envelope);
          await this.outbox.markPublished(envelope.messageId);
        }
        batch = await this.outbox.pullPending(BATCH_SIZE);
      }
    } catch (error) {
      // Mantém a ordem: para no primeiro erro e tenta de novo no próximo tick.
      this.logger.error(`Falha ao publicar o outbox: ${errorMessage(error)}`);
    }
  }
}
