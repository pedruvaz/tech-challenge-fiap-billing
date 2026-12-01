import { Injectable } from '@nestjs/common';
import { COMANDOS } from '../../../contracts/mensagens';
import type { MessageEnvelope } from '../../../messaging/message-envelope';
import type { MessageHandler } from '../../../messaging/message-handler';
import { OutboxStore } from '../../../messaging/outbox/outbox.store';
import { GerarOrcamentoUseCase } from '../../application/use-cases/gerar-orcamento.use-case';
import { OrcamentoError } from '../../domain/orcamento.errors';
import { GerarOrcamentoDto, osIdDe, validarPayload } from './comandos.dto';
import { responderFalha } from './falha';

@Injectable()
export class GerarOrcamentoHandler implements MessageHandler {
  readonly type = COMANDOS.gerarOrcamento;

  constructor(
    private readonly gerar: GerarOrcamentoUseCase,
    private readonly outbox: OutboxStore,
  ) {}

  async handle(envelope: MessageEnvelope): Promise<void> {
    const validado = validarPayload(GerarOrcamentoDto, envelope.payload);
    if (!validado.ok) {
      await responderFalha(
        this.outbox,
        envelope,
        osIdDe(envelope.payload),
        validado.motivo,
      );
      return;
    }
    const { osId, cliente, itens } = validado.valor;
    try {
      await this.gerar.executar({
        osId,
        cliente: { nome: cliente.nome, email: cliente.email },
        itens: itens.map((i) => ({ ...i })),
        sagaId: envelope.sagaId,
        correlationId: envelope.correlationId,
      });
    } catch (error) {
      // Regra de domínio violada: falha definitiva, sem retry/DLQ.
      if (!(error instanceof OrcamentoError)) throw error;
      await responderFalha(this.outbox, envelope, osId, error.message);
    }
  }
}
