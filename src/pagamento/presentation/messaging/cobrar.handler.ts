import { Injectable } from '@nestjs/common';
import { COMANDOS } from '../../../contracts/mensagens';
import type { MessageEnvelope } from '../../../messaging/message-envelope';
import type { MessageHandler } from '../../../messaging/message-handler';
import { OutboxStore } from '../../../messaging/outbox/outbox.store';
import { CobrarUseCase } from '../../application/use-cases/cobrar.use-case';
import { PagamentoError } from '../../domain/pagamento.errors';
import { CobrarDto, identificadoresDe, validarPayload } from './comandos.dto';
import { responderFalhaDeCobranca } from './falha';

@Injectable()
export class CobrarHandler implements MessageHandler {
  readonly type = COMANDOS.cobrar;

  constructor(
    private readonly cobrar: CobrarUseCase,
    private readonly outbox: OutboxStore,
  ) {}

  async handle(envelope: MessageEnvelope): Promise<void> {
    const validado = validarPayload(CobrarDto, envelope.payload);
    if (!validado.ok) {
      await responderFalhaDeCobranca(this.outbox, envelope, {
        ...identificadoresDe(envelope.payload),
        motivo: validado.motivo,
      });
      return;
    }
    const { osId, orcamentoId } = validado.valor;
    try {
      await this.cobrar.executar({
        osId,
        orcamentoId,
        sagaId: envelope.sagaId,
        correlationId: envelope.correlationId,
      });
    } catch (error) {
      // Regra de negócio violada: falha definitiva. Erro do MP/banco
      // propaga: a mensagem não é apagada e, após o maxReceiveCount, vai
      // para a DLQ por redrive.
      if (!(error instanceof PagamentoError)) throw error;
      await responderFalhaDeCobranca(this.outbox, envelope, {
        osId,
        orcamentoId,
        motivo: error.message,
      });
    }
  }
}
