import { Injectable } from '@nestjs/common';
import {
  RESPOSTAS,
  type CobrancaCriadaPayload,
  type CobrarPayload,
} from '../../../contracts/mensagens';
import { OutboxStore } from '../../../messaging/outbox/outbox.store';
import { OrcamentoRepository } from '../../../orcamento/domain/orcamento.repository';
import { Pagamento } from '../../domain/pagamento.entity';
import {
  OrcamentoNaoAprovadoError,
  OrcamentoNaoEncontradoError,
} from '../../domain/pagamento.errors';
import { PagamentoRepository } from '../../domain/pagamento.repository';
import {
  responder,
  type ContextoSaga,
} from '../../../orcamento/application/resposta';
import { GatewayDePagamento } from '../ports/gateway-de-pagamento';
import { UnitOfWork } from '../../../orcamento/application/ports/unit-of-work';

export type CobrarInput = CobrarPayload & ContextoSaga;

export type CobrarOutput = { pagamento: Pagamento; criado: boolean };

@Injectable()
export class CobrarUseCase {
  constructor(
    private readonly pagamentos: PagamentoRepository,
    private readonly orcamentos: OrcamentoRepository,
    private readonly gateway: GatewayDePagamento,
    private readonly outbox: OutboxStore,
    private readonly uow: UnitOfWork,
  ) {}

  async executar(input: CobrarInput): Promise<CobrarOutput> {
    const orcamento = await this.orcamentos.buscarPorId(input.orcamentoId);
    if (!orcamento || orcamento.osId !== input.osId) {
      throw new OrcamentoNaoEncontradoError(input.orcamentoId);
    }
    if (orcamento.status !== 'APROVADO') {
      throw new OrcamentoNaoAprovadoError(orcamento.status);
    }

    // Repetição: devolve a cobrança existente sem chamar o gateway de novo.
    const existente = await this.pagamentos.buscarVigentePorOrcamentoId(
      orcamento.id,
    );
    if (existente) {
      await this.uow.run(() => this.responderCriada(existente, input));
      return { pagamento: existente, criado: false };
    }

    // A chamada de rede acontece FORA da transação do banco. O id do
    // Pagamento é gerado antes: vai ao MP como external_reference e como
    // chave de idempotência.
    const pagamentoId = Pagamento.novoId();
    const { linkPagamento } = await this.gateway.criarCobranca({
      pagamentoId,
      descricao: `Ordem de serviço ${orcamento.osId}`,
      valorCentavos: orcamento.valorTotalCentavos,
      emailPagador: orcamento.clienteEmail,
    });
    const pagamento = Pagamento.criar({
      id: pagamentoId,
      osId: orcamento.osId,
      orcamentoId: orcamento.id,
      valorCentavos: orcamento.valorTotalCentavos,
      linkPagamento,
      sagaId: input.sagaId,
      correlationId: input.correlationId,
    });
    await this.uow.run(async () => {
      await this.pagamentos.salvar(pagamento);
      await this.responderCriada(pagamento, input);
    });
    return { pagamento, criado: true };
  }

  private responderCriada(
    pagamento: Pagamento,
    contexto: ContextoSaga,
  ): Promise<void> {
    return responder<CobrancaCriadaPayload>(
      this.outbox,
      RESPOSTAS.cobrancaCriada,
      {
        pagamentoId: pagamento.id,
        osId: pagamento.osId,
        orcamentoId: pagamento.orcamentoId,
        valorCentavos: pagamento.valorCentavos,
        linkPagamento: pagamento.linkPagamento,
      },
      contexto,
    );
  }
}
