import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  InternalServerErrorException,
  Logger,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBody,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { errorMessage } from '../../../messaging/error-message';
import { ProcessarWebhookUseCase } from '../../application/use-cases/processar-webhook.use-case';
import { assinaturaValida } from './assinatura-mercado-pago';
import { WEBHOOK_CONFIG, type WebhookConfig } from './webhook.config';
import { WebhookResponseDto } from './webhook.dto';

type CorpoWebhook = { type?: unknown; data?: { id?: unknown } } | undefined;

// Rota pública: quem autentica a chamada é a assinatura do Mercado Pago
// (o API Gateway do KAN-90 deve liberar esta rota sem JWT).
@ApiTags('webhooks')
@Controller('webhooks')
export class WebhookController {
  private readonly logger = new Logger(WebhookController.name);

  constructor(
    private readonly processar: ProcessarWebhookUseCase,
    @Inject(WEBHOOK_CONFIG) private readonly config: WebhookConfig,
  ) {}

  @Post('mercado-pago')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Notificação de pagamento do Mercado Pago',
    description:
      'Valida o header x-signature (HMAC-SHA256 com MERCADO_PAGO_WEBHOOK_SECRET sobre `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`), consulta o pagamento na API do MP (não confia no corpo) e confirma ou recusa o Pagamento. Aprovação tardia: RECUSADO vira PAGO; CANCELADO vira PAGO e enfileira o estorno. Só trata `type=payment`. Idempotente.',
  })
  @ApiHeader({
    name: 'x-signature',
    required: true,
    description: 'Assinatura do MP: `ts=<timestamp>,v1=<hmac-sha256-hex>`',
    example:
      'ts=1764590400,v1=3a7bd3e2360a3d29eea436fcfb7e44c735d117c42d1c1835420b6b9942dd4f1b',
  })
  @ApiHeader({
    name: 'x-request-id',
    required: true,
    description: 'Id da requisição, parte do manifesto assinado',
    example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
  })
  @ApiQuery({
    name: 'data.id',
    required: false,
    type: String,
    description: 'Id do pagamento no Mercado Pago',
    example: '1234567890',
  })
  @ApiQuery({
    name: 'type',
    required: false,
    type: String,
    description: 'Tipo da notificação; só `payment` é tratado',
    example: 'payment',
  })
  @ApiBody({
    description:
      'Notificação do Mercado Pago (o Billing usa só `type` e `data.id`)',
    schema: {
      type: 'object',
      example: {
        action: 'payment.updated',
        type: 'payment',
        data: { id: '1234567890' },
      },
    },
  })
  @ApiOkResponse({ type: WebhookResponseDto })
  @ApiResponse({ status: 401, description: 'Assinatura inválida ou ausente' })
  @ApiResponse({
    status: 500,
    description: 'Falha ao consultar o Mercado Pago (ele reenvia)',
  })
  async receber(
    @Headers('x-signature') xSignature: string | undefined,
    @Headers('x-request-id') xRequestId: string | undefined,
    @Query('data.id') dataIdQuery: string | undefined,
    @Query('type') tipoQuery: string | undefined,
    @Body() corpo: CorpoWebhook,
  ): Promise<WebhookResponseDto> {
    const dataId = dataIdQuery ?? textoOuUndefined(corpo?.data?.id);
    this.exigirAssinatura(xSignature, xRequestId, dataId);

    const tipo = tipoQuery ?? textoOuUndefined(corpo?.type);
    if (tipo !== 'payment' || !dataId) {
      return { resultado: 'ignorado' };
    }

    try {
      return { resultado: await this.processar.executar(dataId) };
    } catch (error) {
      this.logger.error(
        `Falha ao processar o webhook do pagamento ${dataId}: ${errorMessage(error)}`,
      );
      throw new InternalServerErrorException(
        'Falha ao consultar o Mercado Pago',
      );
    }
  }

  private exigirAssinatura(
    xSignature: string | undefined,
    xRequestId: string | undefined,
    dataId: string | undefined,
  ): void {
    const { secret, producao } = this.config;
    if (!secret) {
      if (producao) {
        this.logger.error(
          'MERCADO_PAGO_WEBHOOK_SECRET não configurado em produção: webhook recusado',
        );
        throw new UnauthorizedException('Assinatura não verificável');
      }
      this.logger.warn(
        'MERCADO_PAGO_WEBHOOK_SECRET não configurado: webhook aceito sem validar a assinatura (apenas fora de produção)',
      );
      return;
    }
    if (!assinaturaValida({ xSignature, xRequestId, dataId, secret })) {
      throw new UnauthorizedException('Assinatura inválida');
    }
  }
}

function textoOuUndefined(valor: unknown): string | undefined {
  if (typeof valor === 'string' && valor) return valor;
  if (typeof valor === 'number') return String(valor);
  return undefined;
}
