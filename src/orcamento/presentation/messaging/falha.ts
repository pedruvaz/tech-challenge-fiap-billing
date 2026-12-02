import {
  RESPOSTAS,
  type OrcamentoFalhouPayload,
} from '../../../contracts/mensagens';
import type { MessageEnvelope } from '../../../messaging/message-envelope';
import type { OutboxStore } from '../../../messaging/outbox/outbox.store';
import { responder } from '../../application/resposta';

// Comando inválido não vai para a DLQ (reprocessar não adianta): responde
// `billing.orcamento-falhou` e a mensagem é consumida normalmente.
export function responderFalha(
  outbox: OutboxStore,
  envelope: MessageEnvelope,
  osId: string | null,
  motivo: string,
): Promise<void> {
  return responder<OrcamentoFalhouPayload>(
    outbox,
    RESPOSTAS.orcamentoFalhou,
    { osId, motivo },
    envelope,
  );
}
