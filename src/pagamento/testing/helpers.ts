import { InMemoryOutboxStore } from '../../messaging/outbox/outbox.store';
import { Orcamento } from '../../orcamento/domain/orcamento.entity';
import {
  criarAmbiente as criarAmbienteOrcamento,
  novoOrcamento,
  saga,
} from '../../orcamento/testing/helpers';
import { CobrarUseCase } from '../application/use-cases/cobrar.use-case';
import { EstornarPagamentoUseCase } from '../application/use-cases/estornar-pagamento.use-case';
import { ProcessarWebhookUseCase } from '../application/use-cases/processar-webhook.use-case';
import { Pagamento, type PagamentoStatus } from '../domain/pagamento.entity';
import { FakeGatewayDePagamento } from '../infrastructure/gateway/fake-gateway-de-pagamento';
import { InMemoryEstornoRepository } from '../infrastructure/persistence/in-memory-estorno.repository';
import { InMemoryPagamentoRepository } from '../infrastructure/persistence/in-memory-pagamento.repository';

export { respostas, saga } from '../../orcamento/testing/helpers';

export function novoPagamento(
  over: Partial<Parameters<typeof Pagamento.criar>[0]> = {},
) {
  return Pagamento.criar({
    osId: 'os-1',
    orcamentoId: 'orc-1',
    valorCentavos: 20000,
    linkPagamento: 'https://mp.test/checkout',
    ...saga,
    ...over,
  });
}

// Pagamento já no status dado (para estados que o fluxo só alcança por
// caminhos externos, como CANCELADO).
export function pagamentoComStatus(
  status: PagamentoStatus,
  over: Partial<Parameters<typeof Pagamento.criar>[0]> = {},
): Pagamento {
  const p = novoPagamento(over);
  return Pagamento.reconstituir({
    id: p.id,
    osId: p.osId,
    orcamentoId: p.orcamentoId,
    valorCentavos: p.valorCentavos,
    status,
    linkPagamento: p.linkPagamento,
    sagaId: p.sagaId,
    correlationId: p.correlationId,
    criadoEm: p.criadoEm,
    atualizadoEm: p.atualizadoEm,
  });
}

export function criarAmbientePagamento() {
  const base = criarAmbienteOrcamento();
  const outbox: InMemoryOutboxStore = base.outbox;
  const pagamentos = new InMemoryPagamentoRepository();
  const estornos = new InMemoryEstornoRepository();
  const gateway = new FakeGatewayDePagamento();
  const esperas: number[] = [];
  const config = {
    maxTentativas: 3,
    backoffMs: 500,
    sleep: (ms: number) => {
      esperas.push(ms);
      return Promise.resolve();
    },
  };
  const cobrar = new CobrarUseCase(
    pagamentos,
    base.repo,
    gateway,
    outbox,
    base.uow,
  );
  const webhook = new ProcessarWebhookUseCase(
    pagamentos,
    gateway,
    outbox,
    base.uow,
  );

  const estornar = new EstornarPagamentoUseCase(
    pagamentos,
    estornos,
    gateway,
    outbox,
    base.uow,
    config,
  );

  async function orcamentoAprovado(
    over: Partial<Parameters<typeof Orcamento.gerar>[0]> = {},
  ): Promise<Orcamento> {
    const orcamento = novoOrcamento(over);
    orcamento.aprovar();
    await base.repo.salvar(orcamento);
    return orcamento;
  }

  return {
    ...base,
    outbox,
    pagamentos,
    gateway,
    estornos,
    esperas,
    cobrar,
    webhook,
    estornar,
    orcamentoAprovado,
  };
}

// Cobra e confirma o pagamento de um orçamento aprovado.
export async function pagamentoPago(
  env: ReturnType<typeof criarAmbientePagamento>,
) {
  const orcamento = await env.orcamentoAprovado();
  const { pagamento } = await env.cobrar.executar({
    osId: orcamento.osId,
    orcamentoId: orcamento.id,
    ...saga,
  });
  const mercadoPagoPaymentId = env.gateway.aprovar(pagamento.id);
  await env.webhook.executar(mercadoPagoPaymentId);
  for (const { envelope } of await env.outbox.pullPending(100)) {
    await env.outbox.markPublished(envelope.messageId);
  }
  return { orcamento, pagamentoId: pagamento.id, mercadoPagoPaymentId };
}
