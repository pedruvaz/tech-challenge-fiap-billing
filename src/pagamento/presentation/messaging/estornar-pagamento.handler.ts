import { Injectable } from '@nestjs/common';
import { COMANDOS } from '../../../contracts/mensagens';
import type { MessageEnvelope } from '../../../messaging/message-envelope';
import type { MessageHandler } from '../../../messaging/message-handler';
import { OutboxStore } from '../../../messaging/outbox/outbox.store';
import { EstornarPagamentoUseCase } from '../../application/use-cases/estornar-pagamento.use-case';
import { PagamentoError } from '../../domain/pagamento.errors';
import {
  EstornarPagamentoDto,
  identificadoresDe,
  validarPayload,
} from './comandos.dto';
import { responderFalhaDeEstorno } from './falha';

@Injectable()
export class EstornarPagamentoHandler implements MessageHandler {
  readonly type = COMANDOS.estornarPagamento;

  constructor(
    private readonly estornar: EstornarPagamentoUseCase,
    private readonly outbox: OutboxStore,
  ) {}

  async handle(envelope: MessageEnvelope): Promise<void> {
    const validado = validarPayload(EstornarPagamentoDto, envelope.payload);
    if (!validado.ok) {
      await responderFalhaDeEstorno(this.outbox, envelope, {
        osId: identificadoresDe(envelope.payload).osId,
        motivo: validado.motivo,
      });
      return;
    }
    const { osId, motivo } = validado.valor;
    try {
      await this.estornar.executar({
        osId,
        motivo,
        sagaId: envelope.sagaId,
        correlationId: envelope.correlationId,
      });
    } catch (error) {
      // Regra de negócio violada: falha definitiva. Erro do MP/banco
      // propaga: a mensagem não é apagada e vai para a DLQ por redrive.
      if (!(error instanceof PagamentoError)) throw error;
      await responderFalhaDeEstorno(this.outbox, envelope, {
        osId,
        motivo: error.message,
      });
    }
  }
}
