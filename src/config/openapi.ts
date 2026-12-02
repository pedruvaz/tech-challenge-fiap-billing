import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';

// Mesmo documento para o Swagger UI (/docs) e para `npm run openapi`.
export function criarDocumentoOpenApi(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Billing')
    .setDescription(
      [
        'Serviço Billing da oficina: orçamento, cobrança no Mercado Pago e estorno.',
        'A saga é orquestrada pelo OS Service e conversa com o Billing por filas (SQS); a API HTTP cobre só a consulta de orçamentos, o fluxo do link enviado por e-mail ao cliente, o webhook do Mercado Pago e os health checks.',
        'As rotas são públicas: a autenticação é do API Gateway, exceto o webhook, que se autentica pela assinatura do Mercado Pago. Os comandos e respostas da saga estão em docs/contrato-mensagens.md.',
      ].join('\n\n'),
    )
    .setVersion('0.0.1')
    .addTag('orcamentos', 'Consulta de orçamentos')
    .addTag('aprovacao', 'Aprovação ou recusa pelo cliente (link do e-mail)')
    .addTag('webhooks', 'Notificações do Mercado Pago')
    .addTag('health', 'Liveness e readiness')
    .build();
  return SwaggerModule.createDocument(app, config);
}
