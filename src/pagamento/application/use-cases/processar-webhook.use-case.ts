import { Injectable, Logger } from '@nestjs/common';
import {
  RESPOSTAS,
  type PagamentoConfirmadoPayload,
  type PagamentoRecusadoPayload,
} from '../../../contracts/mensagens';
import { OutboxStore } from '../../../messaging/outbox/outbox.store';
import { UnitOfWork } from '../../../orcamento/application/ports/unit-of-work';
import { responder } from '../../../orcamento/application/resposta';
import { PagamentoRepository } from '../../domain/pagamento.repository';
import { GatewayDePagamento } from '../ports/gateway-de-pagamento';
import { decidirPeloStatus } from '../status-mercado-pago';

export type ResultadoWebhook =
  | 'confirmado'
  | 'recusado'
  | 'ignorado' // status que ainda não decide nada
  | 'ja-processado'
  | 'desconhecido'
  | 'valor-divergente';

// Trata a notificação do Mercado Pago. Não confia no corpo do webhook:
// consulta o pagamento na API. Erro do gateway propaga (o webhook responde
// 500 e o MP reenvia).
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
      if (!pagamento.pendente) return 'ja-processado';

      if (decisao === 'PAGO') {
        if (noGateway.valorCentavos !== pagamento.valorCentavos) {
          this.logger.error(
            `Pagamento ${pagamento.id}: valor aprovado no MP (${noGateway.valorCentavos}) difere do cobrado (${pagamento.valorCentavos}); não confirmado`,
          );
          return 'valor-divergente';
        }
        pagamento.confirmar(noGateway.id);
        await this.pagamentos.salvar(pagamento);
        await responder<PagamentoConfirmadoPayload>(
          this.outbox,
          RESPOSTAS.pagamentoConfirmado,
          {
            pagamentoId: pagamento.id,
            osId: pagamento.osId,
            orcamentoId: pagamento.orcamentoId,
            valorCentavos: pagamento.valorCentavos,
            mercadoPagoPaymentId: noGateway.id,
          },
          pagamento,
        );
        return 'confirmado';
      }

      pagamento.recusar();
      await this.pagamentos.salvar(pagamento);
      await responder<PagamentoRecusadoPayload>(
        this.outbox,
        RESPOSTAS.pagamentoRecusado,
        {
          pagamentoId: pagamento.id,
          osId: pagamento.osId,
          orcamentoId: pagamento.orcamentoId,
          motivo: `Pagamento ${noGateway.status} no Mercado Pago`,
        },
        pagamento,
      );
      return 'recusado';
    });
  }
}
