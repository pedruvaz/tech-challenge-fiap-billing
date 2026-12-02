import { ApiProperty } from '@nestjs/swagger';
import type { ResultadoWebhook } from '../../application/use-cases/processar-webhook.use-case';

export class WebhookResponseDto {
  @ApiProperty({
    enum: [
      'confirmado',
      'recusado',
      'ignorado',
      'ja-processado',
      'desconhecido',
      'valor-divergente',
      'estorno-solicitado',
      'conflito-vigente',
    ],
    example: 'confirmado',
    description:
      'confirmado: pagamento PAGO e pagamento-confirmado publicado. recusado: RECUSADO e pagamento-recusado publicado. ignorado: tipo ou status que não decide nada. ja-processado: reenvio. desconhecido: external_reference ausente ou sem pagamento no Billing. valor-divergente: valor aprovado difere do cobrado (não confirma). estorno-solicitado: aprovado depois de cancelado, estorno enfileirado. conflito-vigente: aprovação tardia, mas o orçamento já tem outro pagamento vigente (conciliação manual).',
  })
  resultado!: ResultadoWebhook;
}
