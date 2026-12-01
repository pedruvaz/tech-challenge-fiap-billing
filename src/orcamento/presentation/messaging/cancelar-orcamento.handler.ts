import { Injectable } from '@nestjs/common';
import { COMANDOS } from '../../../contracts/mensagens';
import type { MessageEnvelope } from '../../../messaging/message-envelope';
import type { MessageHandler } from '../../../messaging/message-handler';
import { OutboxStore } from '../../../messaging/outbox/outbox.store';
import { CancelarOrcamentoUseCase } from '../../application/use-cases/cancelar-orcamento.use-case';
import { OrcamentoError } from '../../domain/orcamento.errors';
import { CancelarOrcamentoDto, osIdDe, validarPayload } from './comandos.dto';
import { responderFalha } from './falha';

@Injectable()
export class CancelarOrcamentoHandler implements MessageHandler {
  readonly type = COMANDOS.cancelarOrcamento;

  constructor(
    private readonly cancelar: CancelarOrcamentoUseCase,
    private readonly outbox: OutboxStore,
  ) {}

  async handle(envelope: MessageEnvelope): Promise<void> {
    const validado = validarPayload(CancelarOrcamentoDto, envelope.payload);
    if (!validado.ok) {
      await responderFalha(
        this.outbox,
        envelope,
        osIdDe(envelope.payload),
        validado.motivo,
      );
      return;
    }
    const { osId, motivo } = validado.valor;
    try {
      await this.cancelar.executar({
        osId,
        motivo,
        sagaId: envelope.sagaId,
        correlationId: envelope.correlationId,
      });
    } catch (error) {
      if (!(error instanceof OrcamentoError)) throw error;
      await responderFalha(this.outbox, envelope, osId, error.message);
    }
  }
}
