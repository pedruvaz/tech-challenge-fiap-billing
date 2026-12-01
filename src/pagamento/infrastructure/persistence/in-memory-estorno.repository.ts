import { Injectable } from '@nestjs/common';
import { Estorno } from '../../domain/estorno.entity';
import { EstornoRepository } from '../../domain/estorno.repository';

@Injectable()
export class InMemoryEstornoRepository extends EstornoRepository {
  private readonly porPagamento = new Map<string, Estorno>();

  salvar(estorno: Estorno): Promise<void> {
    this.porPagamento.set(
      estorno.pagamentoId,
      Estorno.reconstituir({
        id: estorno.id,
        pagamentoId: estorno.pagamentoId,
        valorCentavos: estorno.valorCentavos,
        mercadoPagoRefundId: estorno.mercadoPagoRefundId,
        criadoEm: estorno.criadoEm,
      }),
    );
    return Promise.resolve();
  }

  buscarPorPagamentoId(pagamentoId: string): Promise<Estorno | null> {
    return Promise.resolve(this.porPagamento.get(pagamentoId) ?? null);
  }
}
