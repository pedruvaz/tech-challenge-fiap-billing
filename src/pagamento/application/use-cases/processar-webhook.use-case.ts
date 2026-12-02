import { Injectable, Logger } from '@nestjs/common';
import {
  COMANDOS,
  FILAS,
  RESPOSTAS,
  type EstornarPagamentoPayload,
  type PagamentoConfirmadoPayload,
  type PagamentoRecusadoPayload,
} from '../../../contracts/mensagens';
import { createEnvelope } from '../../../messaging/message-envelope';
import { OutboxStore } from '../../../messaging/outbox/outbox.store';
import { UnitOfWork } from '../../../orcamento/application/ports/unit-of-work';
import { responder } from '../../../orcamento/application/resposta';
import type { Pagamento } from '../../domain/pagamento.entity';
import { PagamentoRepository } from '../../domain/pagamento.repository';
import { GatewayDePagamento } from '../ports/gateway-de-pagamento';
import { decidirPeloStatus } from '../status-mercado-pago';

export type ResultadoWebhook =
  | 'confirmado'
  | 'recusado'
  | 'ignorado' // status que ainda não decide nada
  | 'ja-processado'
  | 'desconhecido'
  | 'valor-divergente'
  | 'estorno-solicitado' // aprovado depois de cancelado: devolve o dinheiro
  | 'conflito-vigente'; // aprovação tardia, mas há outro pagamento vigente

const MOTIVO_ESTORNO_TARDIO = 'pagamento recebido após cancelamento';

// Trata a notificação do Mercado Pago. Não confia no corpo do webhook:
// consulta o pagamento na API. Erro do gateway propaga (o webhook responde
// 500 e o MP reenvia).
// Aprovação tardia: um pagamento RECUSADO pode ser aprovado depois (o cliente
// tentou outro cartão na mesma preferência) e vira PAGO; um CANCELADO também
// vira PAGO, mas em vez de confirmar a saga enfileira o estorno.
@Injectable()
export class ProcessarWebhookUseCase {
  private readonly logger = new Logger(ProcessarWebhookUseCase.name);

  constructor(
    private readonly pagamentos: PagamentoRepository,
    private readonly gateway: GatewayDePagamento,
    private readonly outbox: OutboxStore,
    private readonly uow: UnitOfWork,
  ) {}

  async executar(mercadoPagoPaymentId: string): Promise<ResultadoWebhook> {
    const noGateway =
      await this.gateway.consultarPagamento(mercadoPagoPaymentId);
    const decisao = decidirPeloStatus(noGateway.status);
    if (!decisao) return 'ignorado';

    const pagamentoId = noGateway.externalReference;
    if (!pagamentoId) {
      this.logger.warn(
        `Pagamento ${mercadoPagoPaymentId} do MP sem external_reference; ignorado`,
      );
      return 'desconhecido';
    }

    return this.uow.run(async () => {
      const pagamento = await this.pagamentos.buscarPorId(pagamentoId);
      if (!pagamento) {
        // O MP reenviaria para sempre: responde 200 e deixa o warn.
        this.logger.warn(
          `Webhook do pagamento ${mercadoPagoPaymentId} referencia '${pagamentoId}', que não existe no Billing`,
        );
        return 'desconhecido';
      }
      if (decisao === 'RECUSADO') {
        if (!pagamento.pendente) return 'ja-processado';
        return this.recusar(pagamento, noGateway.status);
      }

      // Aprovado. PAGO/ESTORNADO: já tratado (reenvio do webhook).
      if (pagamento.status === 'PAGO' || pagamento.status === 'ESTORNADO') {
        return 'ja-processado';
      }
      if (noGateway.valorCentavos !== pagamento.valorCentavos) {
        this.logger.error(
          `Pagamento ${pagamento.id}: valor aprovado no MP (${noGateway.valorCentavos}) difere do cobrado (${pagamento.valorCentavos}); não confirmado`,
        );
        return 'valor-divergente';
      }
      if (!pagamento.pendente) {
        // Tardio (RECUSADO/CANCELADO): o índice único só admite um vigente.
        const vigente = await this.pagamentos.buscarVigentePorOrcamentoId(
          pagamento.orcamentoId,
        );
        if (vigente && vigente.id !== pagamento.id) {
          this.logger.error(
            `Pagamento ${pagamento.id} aprovado tardiamente no MP (${noGateway.id}), mas o orçamento ${pagamento.orcamentoId} já tem o pagamento vigente ${vigente.id}; requer conciliação manual`,
          );
          return 'conflito-vigente';
        }
      }
      return this.aprovar(pagamento, noGateway.id);
    });
  }

  private async aprovar(
    pagamento: Pagamento,
    mercadoPagoPaymentId: string,
  ): Promise<ResultadoWebhook> {
    const cancelado = pagamento.cancelado;
    pagamento.confirmar(mercadoPagoPaymentId);
    await this.pagamentos.salvar(pagamento);

    if (cancelado) {
      this.logger.warn(
        `Pagamento ${pagamento.id} aprovado (MP ${mercadoPagoPaymentId}) depois de cancelado; estorno solicitado`,
      );
      // Comando para a própria fila de entrada, na mesma transação, dentro da
      // mesma saga.
      await this.outbox.add(
        FILAS.comandos,
        createEnvelope<EstornarPagamentoPayload>(
          COMANDOS.estornarPagamento,
          { osId: pagamento.osId, motivo: MOTIVO_ESTORNO_TARDIO },
          { sagaId: pagamento.sagaId, correlationId: pagamento.correlationId },
        ),
      );
      return 'estorno-solicitado';
    }

    await responder<PagamentoConfirmadoPayload>(
      this.outbox,
      RESPOSTAS.pagamentoConfirmado,
      {
        pagamentoId: pagamento.id,
        osId: pagamento.osId,
        orcamentoId: pagamento.orcamentoId,
        valorCentavos: pagamento.valorCentavos,
        mercadoPagoPaymentId,
      },
      pagamento,
    );
    return 'confirmado';
  }

  private async recusar(
    pagamento: Pagamento,
    statusMercadoPago: string,
  ): Promise<ResultadoWebhook> {
    pagamento.recusar();
    await this.pagamentos.salvar(pagamento);
    await responder<PagamentoRecusadoPayload>(
      this.outbox,
      RESPOSTAS.pagamentoRecusado,
      {
        pagamentoId: pagamento.id,
        osId: pagamento.osId,
        orcamentoId: pagamento.orcamentoId,
        motivo: `Pagamento ${statusMercadoPago} no Mercado Pago`,
      },
      pagamento,
    );
    return 'recusado';
  }
}
