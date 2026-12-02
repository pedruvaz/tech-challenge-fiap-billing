import { Injectable } from '@nestjs/common';
import {
  RESPOSTAS,
  type CobrancaCriadaPayload,
  type CobrarPayload,
} from '../../../contracts/mensagens';
import { OutboxStore } from '../../../messaging/outbox/outbox.store';
import { OrcamentoRepository } from '../../../orcamento/domain/orcamento.repository';
import { Orcamento } from '../../../orcamento/domain/orcamento.entity';
import { Pagamento } from '../../domain/pagamento.entity';
import {
  OrcamentoNaoAprovadoError,
  OrcamentoNaoEncontradoError,
  PagamentoVigenteExistenteError,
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

    // Transação 1: garante (índice único) um Pagamento vigente por orçamento.
    // Já com link, é uma repetição: só responde de novo. Sem link (PENDENTE
    // que o MP não chegou a atender), segue para criar a preferência.
    const { pagamento, criado, respondido } = await this.reservar(
      orcamento,
      input,
    );
    if (respondido) return { pagamento, criado };

    // A chamada de rede acontece FORA da transação do banco. O id do
    // Pagamento vai ao MP como external_reference e como chave de
    // idempotência: repetir a chamada devolve a mesma preferência. Se falhar,
    // o erro propaga (retry/DLQ) e o PENDENTE sem link é reaproveitado.
    const { linkPagamento } = await this.gateway.criarCobranca({
      pagamentoId: pagamento.id,
      descricao: `Ordem de serviço ${orcamento.osId}`,
      valorCentavos: orcamento.valorTotalCentavos,
      emailPagador: orcamento.clienteEmail,
    });

    // Transação 2: grava o link e responde. Relê, pois o webhook pode ter
    // mexido no pagamento nesse intervalo.
    const atual = await this.uow.run(async () => {
      const gravado = await this.pagamentos.buscarPorId(pagamento.id);
      if (!gravado) {
        throw new Error(
          `Pagamento ${pagamento.id} sumiu antes de gravar o link`,
        );
      }
      gravado.definirLink(linkPagamento);
      await this.pagamentos.salvar(gravado);
      await this.responderCriada(gravado, linkPagamento, input);
      return gravado;
    });
    return { pagamento: atual, criado };
  }

  private async reservar(
    orcamento: Orcamento,
    input: CobrarInput,
  ): Promise<{ pagamento: Pagamento; criado: boolean; respondido: boolean }> {
    try {
      return await this.uow.run(() =>
        this.reservarNaTransacao(orcamento, input),
      );
    } catch (error) {
      if (!(error instanceof PagamentoVigenteExistenteError)) throw error;
      // Corrida: outro comando gravou o vigente entre a leitura e a escrita.
      // No Postgres a transação abortou: relê o vigente em uma nova.
      return this.uow.run(() => this.reservarNaTransacao(orcamento, input));
    }
  }

  private async reservarNaTransacao(
    orcamento: Orcamento,
    input: CobrarInput,
  ): Promise<{ pagamento: Pagamento; criado: boolean; respondido: boolean }> {
    const existente = await this.pagamentos.buscarVigentePorOrcamentoId(
      orcamento.id,
    );
    if (existente?.linkPagamento) {
      await this.responderCriada(existente, existente.linkPagamento, input);
      return { pagamento: existente, criado: false, respondido: true };
    }
    if (existente) {
      return { pagamento: existente, criado: false, respondido: false };
    }
    const pagamento = Pagamento.criar({
      id: Pagamento.novoId(),
      osId: orcamento.osId,
      orcamentoId: orcamento.id,
      valorCentavos: orcamento.valorTotalCentavos,
      sagaId: input.sagaId,
      correlationId: input.correlationId,
    });
    await this.pagamentos.salvar(pagamento);
    return { pagamento, criado: true, respondido: false };
  }

  private responderCriada(
    pagamento: Pagamento,
    linkPagamento: string,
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
        linkPagamento,
      },
      contexto,
    );
  }
}
