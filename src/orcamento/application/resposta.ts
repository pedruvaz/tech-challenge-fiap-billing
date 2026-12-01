import { FILAS } from '../../contracts/mensagens';
import { createEnvelope } from '../../messaging/message-envelope';
import type { OutboxStore } from '../../messaging/outbox/outbox.store';

export type ContextoSaga = { sagaId: string; correlationId: string };

// Grava a resposta no outbox (publicada depois pelo OutboxRelay). Deve rodar
// dentro do UnitOfWork, junto da escrita de domínio.
export async function responder<T>(
  outbox: OutboxStore,
  tipo: string,
  payload: T,
  { sagaId, correlationId }: ContextoSaga,
): Promise<void> {
  await outbox.add(
    FILAS.respostas,
    createEnvelope(tipo, payload, { sagaId, correlationId }),
  );
}
