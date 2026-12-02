import { Injectable } from '@nestjs/common';
import {
  GatewayDePagamento,
  GatewayDePagamentoError,
  type CobrancaCriada,
  type CriarCobrancaInput,
  type PagamentoNoGateway,
} from '../../application/ports/gateway-de-pagamento';

// Gateway em memória para dev e testes (usado sem MERCADO_PAGO_ACCESS_TOKEN).
// Os testes simulam o cliente pagando com `aprovar`/`rejeitar`.
@Injectable()
export class FakeGatewayDePagamento extends GatewayDePagamento {
  readonly cobrancas = new Map<string, CriarCobrancaInput>();
  readonly pagamentos = new Map<string, PagamentoNoGateway>();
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
