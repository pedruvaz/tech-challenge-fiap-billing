import { InMemoryOutboxStore } from '../../messaging/outbox/outbox.store';
import { Orcamento } from '../../orcamento/domain/orcamento.entity';
import {
  criarAmbiente as criarAmbienteOrcamento,
  novoOrcamento,
  saga,
} from '../../orcamento/testing/helpers';
import { CobrarUseCase } from '../application/use-cases/cobrar.use-case';
import { ProcessarWebhookUseCase } from '../application/use-cases/processar-webhook.use-case';
import { Pagamento } from '../domain/pagamento.entity';
import { FakeGatewayDePagamento } from '../infrastructure/gateway/fake-gateway-de-pagamento';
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

export function criarAmbientePagamento() {
  const base = criarAmbienteOrcamento();
  const outbox: InMemoryOutboxStore = base.outbox;
  const pagamentos = new InMemoryPagamentoRepository();
  const gateway = new FakeGatewayDePagamento();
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
    cobrar,
    webhook,
    orcamentoAprovado,
  };
}
