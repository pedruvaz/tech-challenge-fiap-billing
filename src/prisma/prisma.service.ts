import { AsyncLocalStorage } from 'node:async_hooks';
import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly transacao =
    new AsyncLocalStorage<Prisma.TransactionClient>();

  constructor() {
    super({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  // Cliente a usar nos repositórios/stores: o da transação em curso (aberta
  // por `executarEmTransacao`) ou o próprio serviço fora dela.
  get client(): Prisma.TransactionClient {
    return this.transacao.getStore() ?? this;
  }

  // Transação interativa propagada via AsyncLocalStorage: tudo que `fn`
  // chamar e usar `client` participa dela. Aninhada, reaproveita a externa.
  executarEmTransacao<T>(fn: () => Promise<T>): Promise<T> {
    if (this.transacao.getStore()) return fn();
    return this.$transaction((tx) => this.transacao.run(tx, fn));
  }
}
