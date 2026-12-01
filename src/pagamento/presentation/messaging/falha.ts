import {
  RESPOSTAS,
  type CobrancaFalhouPayload,
} from '../../../contracts/mensagens';
import type { MessageEnvelope } from '../../../messaging/message-envelope';
import type { OutboxStore } from '../../../messaging/outbox/outbox.store';
import { responder } from '../../../orcamento/application/resposta';

// Comando inválido ou regra de negócio violada não vai para a DLQ
// (reprocessar não adianta): responde `billing.cobranca-falhou`.
export function responderFalhaDeCobranca(
  outbox: OutboxStore,
  envelope: MessageEnvelope,
  falha: CobrancaFalhouPayload,
): Promise<void> {
  return responder<CobrancaFalhouPayload>(
    outbox,
    RESPOSTAS.cobrancaFalhou,
    falha,
    envelope,
  );
}
