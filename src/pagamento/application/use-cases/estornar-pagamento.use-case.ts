import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  RESPOSTAS,
  type EstornarPagamentoPayload,
  type PagamentoEstornadoPayload,
} from '../../../contracts/mensagens';
import { errorMessage } from '../../../messaging/error-message';
import { OutboxStore } from '../../../messaging/outbox/outbox.store';
import { UnitOfWork } from '../../../orcamento/application/ports/unit-of-work';
import {
  responder,
  type ContextoSaga,
} from '../../../orcamento/application/resposta';
import { Estorno } from '../../domain/estorno.entity';
import { EstornoRepository } from '../../domain/estorno.repository';
import type { Pagamento } from '../../domain/pagamento.entity';
import { PagamentoRepository } from '../../domain/pagamento.repository';
import { ESTORNO_CONFIG, type EstornoConfig } from '../estorno.config';
import {
  GatewayDePagamento,
  GatewayDePagamentoError,
} from '../ports/gateway-de-pagamento';

// `id` nulo: o MP já havia estornado e só o status foi consultado.
type EstornoRealizado = { id: string | null; valorCentavos: number };

// Status do MP que significam "o dinheiro já foi devolvido".
const STATUS_JA_ESTORNADO = ['refunded', 'charged_back'];

export type EstornarPagamentoInput = EstornarPagamentoPayload & ContextoSaga;

// Compensação da saga. Idempotente: repetir o comando só responde de novo
// (sem chamar o Mercado Pago). Falha do MP depois das tentativas propaga:
// a mensagem não é apagada e o redrive da fila a manda para a DLQ
// (`maxReceiveCount` configurado no Terraform, KAN-88).
@Injectable()
export class EstornarPagamentoUseCase {
  private readonly logger = new Logger(EstornarPagamentoUseCase.name);

  constructor(
    private readonly pagamentos: PagamentoRepository,
    private readonly estornos: EstornoRepository,
    private readonly gateway: GatewayDePagamento,
    private readonly outbox: OutboxStore,
    private readonly uow: UnitOfWork,
    @Inject(ESTORNO_CONFIG) private readonly config: EstornoConfig,
  ) {}

  async executar(input: EstornarPagamentoInput): Promise<void> {
    const doOs = await this.pagamentos.buscarPorOsId(input.osId);
    const pago = doOs.find((p) => p.status === 'PAGO');
    if (pago) return this.estornarPago(pago, input);

    const estornado = doOs.find((p) => p.status === 'ESTORNADO');
    if (estornado) return this.responderJaEstornado(estornado, input);

    return this.semPagamentoPago(doOs, input);
  }

  private async estornarPago(
    pagamento: Pagamento,
    input: EstornarPagamentoInput,
  ): Promise<void> {
    // Chamada ao MP FORA da transação do banco; o resultado é gravado depois.
    const refund = await this.estornarComRetentativas(pagamento);
    await this.uow.run(async () => {
      const estorno = Estorno.registrar({
        pagamentoId: pagamento.id,
        valorCentavos: refund.valorCentavos,
        mercadoPagoRefundId: refund.id,
      });
      pagamento.estornar();
      await this.estornos.salvar(estorno);
      await this.pagamentos.salvar(pagamento);
      await this.responderEstornado(pagamento, estorno, input);
    });
  }

  private async responderJaEstornado(
    pagamento: Pagamento,
    input: EstornarPagamentoInput,
  ): Promise<void> {
    const estorno = await this.estornos.buscarPorPagamentoId(pagamento.id);
    await this.uow.run(() =>
      estorno
        ? this.responderEstornado(pagamento, estorno, input)
        : this.responderSemValor(pagamento.id, input),
    );
  }

  // Sem pagamento PAGO não há o que devolver: cancela o PENDENTE (se houver)
  // e responde com valor 0 para a compensação do orquestrador terminar.
  private semPagamentoPago(
    doOs: Pagamento[],
    input: EstornarPagamentoInput,
  ): Promise<void> {
    return this.uow.run(async () => {
      const pendentes = doOs.filter((p) => p.pendente);
      for (const pendente of pendentes) {
        pendente.cancelar();
        await this.pagamentos.salvar(pendente);
      }
      const referencia = pendentes[0] ?? doOs[0];
      await this.responderSemValor(referencia?.id ?? null, input);
    });
  }

  private async estornarComRetentativas(
    pagamento: Pagamento,
  ): Promise<EstornoRealizado> {
    const { maxTentativas, backoffMs, sleep } = this.config;
    // Chave estável por pagamento: o MP não estorna duas vezes.
    const idempotencyKey = `estorno-${pagamento.id}`;
    const paymentId = pagamento.mercadoPagoPaymentId;
    if (!paymentId) {
      // Inconsistência de dados (PAGO sempre guarda o id): não adianta tentar.
      throw new Error(
        `Pagamento ${pagamento.id} está PAGO sem mercadoPagoPaymentId`,
      );
    }
    for (let tentativa = 1; ; tentativa++) {
      try {
        return await this.gateway.estornar(paymentId, { idempotencyKey });
      } catch (error) {
        const retentavel =
          error instanceof GatewayDePagamentoError && error.retentavel;
        // 4xx não retentável: o MP pode já ter estornado (ex.: estorno feito
        // pelo painel ou por tentativa anterior). Confere antes de desistir.
        if (error instanceof GatewayDePagamentoError && !error.retentavel) {
          const jaEstornado = await this.jaEstornadoNoGateway(
            pagamento,
            paymentId,
            error,
          );
          if (jaEstornado) return jaEstornado;
        }
        if (!retentavel || tentativa >= maxTentativas) throw error;
        const espera = backoffMs * 2 ** (tentativa - 1);
        this.logger.warn(
          `Estorno do pagamento ${pagamento.id} falhou (tentativa ${tentativa}/${maxTentativas}): ${errorMessage(error)}. Nova tentativa em ${espera}ms`,
        );
        await sleep(espera);
      }
    }
  }

  private async jaEstornadoNoGateway(
    pagamento: Pagamento,
    paymentId: string,
    erroDoEstorno: GatewayDePagamentoError,
  ): Promise<EstornoRealizado | null> {
    try {
      const noGateway = await this.gateway.consultarPagamento(paymentId);
      if (!STATUS_JA_ESTORNADO.includes(noGateway.status)) return null;
      this.logger.warn(
        `Estorno do pagamento ${pagamento.id} recusado pelo MP (${errorMessage(erroDoEstorno)}), mas o pagamento já consta como '${noGateway.status}'; tratado como estornado`,
      );
      return { id: null, valorCentavos: pagamento.valorCentavos };
    } catch (error) {
      // Não conseguiu conferir: segue com o erro original do estorno.
      this.logger.warn(
        `Não foi possível consultar o pagamento ${pagamento.id} no MP após o estorno falhar: ${errorMessage(error)}`,
      );
      return null;
    }
  }

  private responderEstornado(
    pagamento: Pagamento,
    estorno: Estorno,
    contexto: ContextoSaga,
  ): Promise<void> {
    return responder<PagamentoEstornadoPayload>(
      this.outbox,
      RESPOSTAS.pagamentoEstornado,
      {
        pagamentoId: pagamento.id,
        osId: pagamento.osId,
        valorEstornadoCentavos: estorno.valorCentavos,
        mercadoPagoRefundId: estorno.mercadoPagoRefundId,
      },
      contexto,
    );
  }

  private responderSemValor(
    pagamentoId: string | null,
    input: EstornarPagamentoInput,
  ): Promise<void> {
    return responder<PagamentoEstornadoPayload>(
      this.outbox,
      RESPOSTAS.pagamentoEstornado,
      {
        pagamentoId,
        osId: input.osId,
        valorEstornadoCentavos: 0,
        mercadoPagoRefundId: null,
      },
      input,
    );
  }
}
