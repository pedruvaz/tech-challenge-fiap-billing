import { Logger, Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { MessagingModule } from '../messaging/messaging.module';
import {
  APROVACAO_BASE_URL,
  NotificadorDeOrcamento,
} from './application/ports/notificador-de-orcamento';
import { UnitOfWork } from './application/ports/unit-of-work';
import { AprovarOrcamentoUseCase } from './application/use-cases/aprovar-orcamento.use-case';
import { CancelarOrcamentoUseCase } from './application/use-cases/cancelar-orcamento.use-case';
import { ConsultarOrcamentoUseCase } from './application/use-cases/consultar-orcamento.use-case';
import { GerarOrcamentoUseCase } from './application/use-cases/gerar-orcamento.use-case';
import { RecusarOrcamentoUseCase } from './application/use-cases/recusar-orcamento.use-case';
import { OrcamentoRepository } from './domain/orcamento.repository';
import { LogNotificador } from './infrastructure/notificacao/log-notificador';
import { ResendNotificador } from './infrastructure/notificacao/resend-notificador';
import { InMemoryOrcamentoRepository } from './infrastructure/persistence/in-memory-orcamento.repository';
import { InMemoryUnitOfWork } from './infrastructure/persistence/in-memory-unit-of-work';
import { PrismaOrcamentoRepository } from './infrastructure/persistence/prisma-orcamento.repository';
import { PrismaUnitOfWork } from './infrastructure/persistence/prisma-unit-of-work';
import { AprovacaoController } from './presentation/http/aprovacao.controller';
import { OrcamentoExceptionFilter } from './presentation/http/orcamento-exception.filter';
import { OrcamentoController } from './presentation/http/orcamento.controller';
import { CancelarOrcamentoHandler } from './presentation/messaging/cancelar-orcamento.handler';
import { GerarOrcamentoHandler } from './presentation/messaging/gerar-orcamento.handler';

export function resolverBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = env.APP_URL?.replace(/\/+$/, '');
  if (url) return url;
  if (env.NODE_ENV === 'production') {
    new Logger('OrcamentoModule').warn(
      'APP_URL não configurada: os links de aprovação do e-mail apontarão para localhost.',
    );
  }
  return 'http://localhost:3000';
}

// Casos de uso e adapters (sem controllers nem handlers). Separado para que
// os handlers, registrados via MessagingModule.forFeature, enxerguem os
// casos de uso.
@Module({})
export class OrcamentoCoreModule {
  // `database`: true usa Postgres (Prisma); false, memória (dev e testes).
  static register(options: { database: boolean }): DynamicModule {
    const casosDeUso = [
      GerarOrcamentoUseCase,
      AprovarOrcamentoUseCase,
      RecusarOrcamentoUseCase,
      CancelarOrcamentoUseCase,
      ConsultarOrcamentoUseCase,
    ];
    return {
      module: OrcamentoCoreModule,
      providers: [
        ...casosDeUso,
        {
          provide: OrcamentoRepository,
          useClass: options.database
            ? PrismaOrcamentoRepository
            : InMemoryOrcamentoRepository,
        },
        {
          provide: UnitOfWork,
          useClass: options.database ? PrismaUnitOfWork : InMemoryUnitOfWork,
        },
        {
          provide: NotificadorDeOrcamento,
          useClass: process.env.RESEND_API_KEY
            ? ResendNotificador
            : LogNotificador,
        },
        { provide: APROVACAO_BASE_URL, useFactory: () => resolverBaseUrl() },
      ],
      exports: [...casosDeUso, OrcamentoRepository],
    };
  }
}

@Module({})
export class OrcamentoModule {
  static register(options: { database: boolean }): DynamicModule {
    const core = OrcamentoCoreModule.register(options);
    return {
      module: OrcamentoModule,
      imports: [
        core,
        MessagingModule.forFeature(
          [GerarOrcamentoHandler, CancelarOrcamentoHandler],
          { imports: [core] },
        ),
      ],
      controllers: [OrcamentoController, AprovacaoController],
      providers: [{ provide: APP_FILTER, useClass: OrcamentoExceptionFilter }],
    };
  }
}
