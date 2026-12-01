import {
  RESPOSTAS,
  type CobrancaFalhouPayload,
  type EstornoFalhouPayload,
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

// Comando de estorno inválido: reprocessar não adianta. Falha do Mercado Pago
// NÃO passa por aqui: propaga para a mensagem ir à DLQ.
export function responderFalhaDeEstorno(
  outbox: OutboxStore,
  envelope: MessageEnvelope,
  falha: EstornoFalhouPayload,
): Promise<void> {
  return responder<EstornoFalhouPayload>(
    outbox,
    RESPOSTAS.estornoFalhou,
    falha,
    envelope,
  );
}
