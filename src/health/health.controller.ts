import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HealthCheck, HealthCheckService } from '@nestjs/terminus';
import { MessagingHealthIndicator } from './messaging.health';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly messaging: MessagingHealthIndicator,
  ) {}

  // Liveness: o processo responde. Não checa dependências.
  @Get('live')
  @HealthCheck()
  @ApiOperation({
    summary: 'Liveness',
    description: 'O processo responde. Não checa dependências.',
  })
  live() {
    return this.health.check([]);
  }

  // Readiness: dependências prontas para receber tráfego. Serviços que
  // adicionarem banco incluem o indicador dele aqui.
  @Get('ready')
  @HealthCheck()
  @ApiOperation({
    summary: 'Readiness',
    description: 'Dependências prontas para receber tráfego (mensageria).',
  })
  @ApiResponse({
    status: 503,
    description: 'Alguma dependência indisponível',
  })
  ready() {
    return this.health.check([() => this.messaging.check()]);
  }
}
