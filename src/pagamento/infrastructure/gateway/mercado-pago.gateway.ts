import { Inject, Injectable } from '@nestjs/common';
import { errorMessage } from '../../../messaging/error-message';
import {
  GatewayDePagamento,
  GatewayDePagamentoError,
  type CobrancaCriada,
  type CriarCobrancaInput,
  type EstornarInput,
  type EstornoNoGateway,
  type PagamentoNoGateway,
} from '../../application/ports/gateway-de-pagamento';
import {
  MERCADO_PAGO_CONFIG,
  type MercadoPagoConfig,
} from './mercado-pago.config';

const API = 'https://api.mercadopago.com';

type PreferenciaResposta = { init_point?: string; sandbox_init_point?: string };
type EstornoResposta = { id: number | string; amount: number };
type PagamentoResposta = {
  id: number | string;
  status: string;
  external_reference?: string | null;
  transaction_amount: number;
};

// Adapter do Mercado Pago (Checkout Pro) com `fetch` nativo.
@Injectable()
export class MercadoPagoGateway extends GatewayDePagamento {
  constructor(
    @Inject(MERCADO_PAGO_CONFIG) private readonly config: MercadoPagoConfig,
  ) {
    super();
  }

  async criarCobranca(input: CriarCobrancaInput): Promise<CobrancaCriada> {
    const preferencia = await this.requisitar<PreferenciaResposta>(
      'POST',
      '/checkout/preferences',
      {
        items: [
          {
            title: input.descricao,
            quantity: 1,
            unit_price: input.valorCentavos / 100,
            currency_id: 'BRL',
          },
        ],
        external_reference: input.pagamentoId,
        notification_url: this.config.notificationUrl,
        payer: { email: input.emailPagador },
      },
      input.pagamentoId,
    );
    const linkPagamento = this.config.sandbox
      ? preferencia.sandbox_init_point
      : preferencia.init_point;
    if (!linkPagamento) {
      throw new GatewayDePagamentoError(
        'Mercado Pago não devolveu o link de pagamento',
        undefined,
        false,
      );
    }
    return { linkPagamento };
  }

  async consultarPagamento(
    mercadoPagoPaymentId: string,
  ): Promise<PagamentoNoGateway> {
    const pagamento = await this.requisitar<PagamentoResposta>(
      'GET',
      `/v1/payments/${encodeURIComponent(mercadoPagoPaymentId)}`,
    );
    return {
      id: String(pagamento.id),
      status: pagamento.status,
      externalReference: pagamento.external_reference ?? null,
      valorCentavos: Math.round(pagamento.transaction_amount * 100),
    };
  }

  async estornar(
    mercadoPagoPaymentId: string,
    { idempotencyKey }: EstornarInput,
  ): Promise<EstornoNoGateway> {
    // Sem corpo: estorno total.
    const estorno = await this.requisitar<EstornoResposta>(
      'POST',
      `/v1/payments/${encodeURIComponent(mercadoPagoPaymentId)}/refunds`,
      undefined,
      idempotencyKey,
    );
    return {
      id: String(estorno.id),
      valorCentavos: Math.round(estorno.amount * 100),
    };
  }

  private async requisitar<T>(
    metodo: 'GET' | 'POST',
    caminho: string,
    corpo?: unknown,
    idempotencyKey?: string,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.config.accessToken}`,
    };
    if (corpo !== undefined) headers['Content-Type'] = 'application/json';
    if (idempotencyKey) headers['X-Idempotency-Key'] = idempotencyKey;

    let resposta: Response;
    try {
      resposta = await fetch(`${API}${caminho}`, {
        method: metodo,
        headers,
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (error) {
      throw new GatewayDePagamentoError(
        `Falha de rede/timeout no Mercado Pago: ${errorMessage(error)}`,
        undefined,
        true,
      );
    }

    if (!resposta.ok) {
      const detalhe = await resposta.text().catch(() => '');
      throw new GatewayDePagamentoError(
        `Mercado Pago respondeu ${resposta.status} em ${metodo} ${caminho}: ${detalhe.slice(0, 300)}`,
        resposta.status,
        resposta.status >= 500 || resposta.status === 429,
      );
    }
    try {
      return (await resposta.json()) as T;
    } catch (error) {
      throw new GatewayDePagamentoError(
        `Resposta inválida do Mercado Pago: ${errorMessage(error)}`,
        resposta.status,
        false,
      );
    }
  }
}
