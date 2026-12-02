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
    ],
  })
  resultado!: ResultadoWebhook;
}
