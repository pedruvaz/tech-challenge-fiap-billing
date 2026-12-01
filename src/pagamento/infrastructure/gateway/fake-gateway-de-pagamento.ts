import { Injectable } from '@nestjs/common';
import {
  GatewayDePagamento,
  GatewayDePagamentoError,
  type CobrancaCriada,
  type CriarCobrancaInput,
  type EstornarInput,
  type EstornoNoGateway,
  type PagamentoNoGateway,
} from '../../application/ports/gateway-de-pagamento';

// Gateway em memória para dev e testes (usado sem MERCADO_PAGO_ACCESS_TOKEN).
// Os testes simulam o cliente pagando com `aprovar`/`rejeitar`.
@Injectable()
export class FakeGatewayDePagamento extends GatewayDePagamento {
  readonly cobrancas = new Map<string, CriarCobrancaInput>();
  readonly pagamentos = new Map<string, PagamentoNoGateway>();
  // Estornos por idempotencyKey (a mesma chave devolve o mesmo estorno).
  readonly estornos = new Map<string, EstornoNoGateway>();
  chamadasDeEstorno = 0;
  private falhasDeEstorno: {
    erro: GatewayDePagamentoError;
    restantes: number;
  } | null = null;
  private seq = 0;

  criarCobranca(input: CriarCobrancaInput): Promise<CobrancaCriada> {
    this.cobrancas.set(input.pagamentoId, { ...input });
    return Promise.resolve({
      linkPagamento: `https://mercadopago.fake/checkout/${input.pagamentoId}`,
    });
  }

  consultarPagamento(id: string): Promise<PagamentoNoGateway> {
    const pagamento = this.pagamentos.get(id);
    if (!pagamento) {
      return Promise.reject(
        new GatewayDePagamentoError(
          `Pagamento ${id} não existe no gateway fake`,
          404,
          false,
        ),
      );
    }
    return Promise.resolve({ ...pagamento });
  }

  async estornar(
    mercadoPagoPaymentId: string,
    { idempotencyKey }: EstornarInput,
  ): Promise<EstornoNoGateway> {
    this.chamadasDeEstorno++;
    if (this.falhasDeEstorno && this.falhasDeEstorno.restantes > 0) {
      this.falhasDeEstorno.restantes--;
      throw this.falhasDeEstorno.erro;
    }
    const existente = this.estornos.get(idempotencyKey);
    if (existente) return { ...existente };
    const pagamento = await this.consultarPagamento(mercadoPagoPaymentId);
    const estorno = {
      id: `refund-${++this.seq}`,
      valorCentavos: pagamento.valorCentavos,
    };
    this.estornos.set(idempotencyKey, estorno);
    return { ...estorno };
  }

  // Faz as próximas `vezes` chamadas de `estornar` falharem com `erro`
  // (default: todas as seguintes).
  programarFalhaDeEstorno(erro: GatewayDePagamentoError, vezes = Infinity) {
    this.falhasDeEstorno = { erro, restantes: vezes };
  }

  aprovar(pagamentoId: string): string {
    return this.registrar(pagamentoId, 'approved');
  }

  rejeitar(pagamentoId: string): string {
    return this.registrar(pagamentoId, 'rejected');
  }

  // Registra um pagamento com status arbitrário (ex.: 'pending').
  registrar(pagamentoId: string, status: string): string {
    const cobranca = this.cobrancas.get(pagamentoId);
    const id = String(1_000_000 + ++this.seq);
    this.pagamentos.set(id, {
      id,
      status,
      externalReference: pagamentoId,
      valorCentavos: cobranca?.valorCentavos ?? 0,
    });
    return id;
  }
}
