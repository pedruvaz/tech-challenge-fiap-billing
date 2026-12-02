export type CriarCobrancaInput = {
  pagamentoId: string;
  descricao: string;
  valorCentavos: number;
  emailPagador: string;
};

export type CobrancaCriada = { linkPagamento: string };

export type PagamentoNoGateway = {
  id: string;
  // Status do gateway (Mercado Pago): approved, rejected, pending...
  status: string;
  externalReference: string | null;
  valorCentavos: number;
};

export type EstornarInput = { idempotencyKey: string };

export type EstornoNoGateway = { id: string; valorCentavos: number };

// Falha de infraestrutura ao falar com o gateway (rede, timeout, 4xx/5xx).
// `retentavel`: vale tentar de novo (rede, 5xx, 429).
export class GatewayDePagamentoError extends Error {
  constructor(
    message: string,
    readonly status: number | undefined,
    readonly retentavel: boolean,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

// Porta do provedor de pagamento (Mercado Pago). Classe abstrata para servir
// de token de DI.
export abstract class GatewayDePagamento {
  abstract criarCobranca(input: CriarCobrancaInput): Promise<CobrancaCriada>;
  abstract consultarPagamento(
    mercadoPagoPaymentId: string,
  ): Promise<PagamentoNoGateway>;
  // Estorno total. A mesma `idempotencyKey` devolve o mesmo estorno.
  abstract estornar(
    mercadoPagoPaymentId: string,
    input: EstornarInput,
  ): Promise<EstornoNoGateway>;
}
