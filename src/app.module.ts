import { Module } from '@nestjs/common';
import { usarBanco } from './config/database';
import { HealthModule } from './health/health.module';
import { LoggerModule } from './libs/logger/logger.module';
import { MessagingModule } from './messaging/messaging.module';
import { OrcamentoModule } from './orcamento/orcamento.module';
import { PagamentoModule } from './pagamento/pagamento.module';
import { PrismaModule } from './prisma/prisma.module';

const database = usarBanco();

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
