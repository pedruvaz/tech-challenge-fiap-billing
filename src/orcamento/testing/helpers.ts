import { createEnvelope } from '../../messaging/message-envelope';
import { InMemoryOutboxStore } from '../../messaging/outbox/outbox.store';
import {
  NotificadorDeOrcamento,
  type PedidoDeAprovacao,
} from '../application/ports/notificador-de-orcamento';
import { GerarOrcamentoUseCase } from '../application/use-cases/gerar-orcamento.use-case';
import { Orcamento, type ItemOrcamento } from '../domain/orcamento.entity';
import { InMemoryOrcamentoRepository } from '../infrastructure/persistence/in-memory-orcamento.repository';
import { InMemoryUnitOfWork } from '../infrastructure/persistence/in-memory-unit-of-work';

export const BASE_URL = 'http://api.test';

export const itens: ItemOrcamento[] = [
  {
    tipo: 'SERVICO',
    referenciaId: 's-1',
    descricao: 'Troca de óleo',
    quantidade: 1,
    precoUnitarioCentavos: 15000,
  },
  {
    tipo: 'PECA',
    referenciaId: 'p-1',
    descricao: 'Filtro',
    quantidade: 2,
    precoUnitarioCentavos: 2500,
  },
];

export const saga = { sagaId: 'saga-1', correlationId: 'corr-1' };

export function novoOrcamento(
  over: Partial<Parameters<typeof Orcamento.gerar>[0]> = {},
) {
  return Orcamento.gerar({
    osId: 'os-1',
    clienteNome: 'Maria',
    clienteEmail: 'maria@example.com',
    itens,
    ...saga,
    ...over,
  });
}

export class NotificadorSpy extends NotificadorDeOrcamento {
  readonly enviados: PedidoDeAprovacao[] = [];
  falhar = false;

  enviarParaAprovacao(pedido: PedidoDeAprovacao): Promise<void> {
    if (this.falhar) return Promise.reject(new Error('smtp fora'));
    this.enviados.push(pedido);
    return Promise.resolve();
  }
}

export function criarAmbiente() {
  const repo = new InMemoryOrcamentoRepository();
  const outbox = new InMemoryOutboxStore();
  const uow = new InMemoryUnitOfWork();
  const notificador = new NotificadorSpy();
  const gerar = new GerarOrcamentoUseCase(
    repo,
    outbox,
    uow,
    notificador,
    BASE_URL,
  );
  return { repo, outbox, uow, notificador, gerar };
}

export async function respostas(outbox: InMemoryOutboxStore) {
  const pendentes = await outbox.pullPending(100);
  return pendentes.map((p) => p.envelope);
}

export function comando(type: string, payload: unknown) {
  return createEnvelope(type, payload, { ...saga });
}
