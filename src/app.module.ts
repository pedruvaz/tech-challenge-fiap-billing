import { Module } from '@nestjs/common';
import { HealthModule } from './health/health.module';
import { LoggerModule } from './libs/logger/logger.module';
import { MessagingModule } from './messaging/messaging.module';
import { OrcamentoModule } from './orcamento/orcamento.module';
import { PagamentoModule } from './pagamento/pagamento.module';
import { PrismaModule } from './prisma/prisma.module';

// Com DATABASE_URL: Postgres (Prisma). Sem: tudo em memória (dev e testes).
const database = Boolean(process.env.DATABASE_URL);

@Module({
  imports: [
    LoggerModule,
    ...(database ? [PrismaModule] : []),
    MessagingModule.forRoot({ database }),
    HealthModule,
    OrcamentoModule.register({ database }),
    PagamentoModule.register({ database }),
  ],
})
export class AppModule {}
