import { Logger, Module, type DynamicModule } from '@nestjs/common';
import { MessagingModule } from '../messaging/messaging.module';
import { OrcamentoCoreModule } from '../orcamento/orcamento.module';
import { GatewayDePagamento } from './application/ports/gateway-de-pagamento';
import { ESTORNO_CONFIG, lerConfigEstorno } from './application/estorno.config';
import { EstornarPagamentoUseCase } from './application/use-cases/estornar-pagamento.use-case';
import { CobrarUseCase } from './application/use-cases/cobrar.use-case';
import { ProcessarWebhookUseCase } from './application/use-cases/processar-webhook.use-case';
import { EstornoRepository } from './domain/estorno.repository';
import { PagamentoRepository } from './domain/pagamento.repository';
import { FakeGatewayDePagamento } from './infrastructure/gateway/fake-gateway-de-pagamento';
import {
  lerConfigMercadoPago,
  MERCADO_PAGO_CONFIG,
} from './infrastructure/gateway/mercado-pago.config';
import { MercadoPagoGateway } from './infrastructure/gateway/mercado-pago.gateway';
import { InMemoryEstornoRepository } from './infrastructure/persistence/in-memory-estorno.repository';
import { InMemoryPagamentoRepository } from './infrastructure/persistence/in-memory-pagamento.repository';
import { PrismaEstornoRepository } from './infrastructure/persistence/prisma-estorno.repository';
import { PrismaPagamentoRepository } from './infrastructure/persistence/prisma-pagamento.repository';
import {
  lerConfigWebhook,
  WEBHOOK_CONFIG,
} from './presentation/http/webhook.config';
import { WebhookController } from './presentation/http/webhook.controller';
import { EstornarPagamentoHandler } from './presentation/messaging/estornar-pagamento.handler';
import { CobrarHandler } from './presentation/messaging/cobrar.handler';

// Casos de uso e adapters (sem controllers nem handlers), para os handlers
// registrados via MessagingModule.forFeature enxergarem os casos de uso.
@Module({})
export class PagamentoCoreModule {
  // `database`: true usa Postgres (Prisma); false, memória (dev e testes).
  static register(options: { database: boolean }): DynamicModule {
    const casosDeUso = [
      CobrarUseCase,
      ProcessarWebhookUseCase,
      EstornarPagamentoUseCase,
    ];
    const comMercadoPago = Boolean(process.env.MERCADO_PAGO_ACCESS_TOKEN);
    if (!comMercadoPago && process.env.NODE_ENV === 'production') {
      new Logger('PagamentoModule').error(
        'MERCADO_PAGO_ACCESS_TOKEN não configurado em produção: usando o gateway FAKE, nenhuma cobrança real será criada.',
      );
    }
    return {
      module: PagamentoCoreModule,
      imports: [OrcamentoCoreModule.register(options)],
      providers: [
        ...casosDeUso,
        {
          provide: PagamentoRepository,
          useClass: options.database
            ? PrismaPagamentoRepository
            : InMemoryPagamentoRepository,
        },
        {
          provide: EstornoRepository,
          useClass: options.database
            ? PrismaEstornoRepository
            : InMemoryEstornoRepository,
        },
        { provide: ESTORNO_CONFIG, useFactory: () => lerConfigEstorno() },
        {
          provide: MERCADO_PAGO_CONFIG,
          useFactory: () => lerConfigMercadoPago(),
        },
        {
          provide: GatewayDePagamento,
          useClass: comMercadoPago
            ? MercadoPagoGateway
            : FakeGatewayDePagamento,
        },
      ],
      exports: [...casosDeUso, PagamentoRepository, GatewayDePagamento],
    };
  }
}

@Module({})
export class PagamentoModule {
  static register(options: { database: boolean }): DynamicModule {
    const core = PagamentoCoreModule.register(options);
    return {
      module: PagamentoModule,
      imports: [
        core,
        MessagingModule.forFeature([CobrarHandler, EstornarPagamentoHandler], {
          imports: [core],
        }),
      ],
      controllers: [WebhookController],
      providers: [
        { provide: WEBHOOK_CONFIG, useFactory: () => lerConfigWebhook() },
      ],
    };
  }
}
