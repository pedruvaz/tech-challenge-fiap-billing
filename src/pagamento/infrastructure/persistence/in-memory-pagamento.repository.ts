import { Injectable } from '@nestjs/common';
import { Pagamento } from '../../domain/pagamento.entity';
import { PagamentoVigenteExistenteError } from '../../domain/pagamento.errors';
import { PagamentoRepository } from '../../domain/pagamento.repository';

// Usado sem DATABASE_URL (dev e testes). Guarda cópias para não vazar
// referências mutáveis entre quem salva e quem lê.
@Injectable()
export class InMemoryPagamentoRepository extends PagamentoRepository {
  private readonly porId = new Map<string, Pagamento>();

  private static copia(p: Pagamento): Pagamento {
    return Pagamento.reconstituir({
      id: p.id,
      osId: p.osId,
      orcamentoId: p.orcamentoId,
      valorCentavos: p.valorCentavos,
      status: p.status,
      linkPagamento: p.linkPagamento,
      mercadoPagoPaymentId: p.mercadoPagoPaymentId,
      sagaId: p.sagaId,
      correlationId: p.correlationId,
      criadoEm: p.criadoEm,
      atualizadoEm: p.atualizadoEm,
    });
  }

  salvar(pagamento: Pagamento): Promise<void> {
    // Mesma regra do índice único parcial: um vigente por orçamento.
    const conflito =
      pagamento.vigente &&
      [...this.porId.values()].some(
        (x) =>
          x.orcamentoId === pagamento.orcamentoId &&
          x.vigente &&
          x.id !== pagamento.id,
      );
    if (conflito) {
      return Promise.reject(
        new PagamentoVigenteExistenteError(pagamento.orcamentoId),
      );
    }
    this.porId.set(pagamento.id, InMemoryPagamentoRepository.copia(pagamento));
    return Promise.resolve();
  }

  buscarPorId(id: string): Promise<Pagamento | null> {
    const p = this.porId.get(id);
    return Promise.resolve(p ? InMemoryPagamentoRepository.copia(p) : null);
  }

  buscarPorOsId(osId: string): Promise<Pagamento[]> {
    return Promise.resolve(
      [...this.porId.values()]
        .filter((p) => p.osId === osId)
        .sort((a, b) => b.criadoEm.getTime() - a.criadoEm.getTime())
        .map((p) => InMemoryPagamentoRepository.copia(p)),
    );
  }

  buscarVigentePorOrcamentoId(orcamentoId: string): Promise<Pagamento | null> {
    const p = [...this.porId.values()].find(
      (x) => x.orcamentoId === orcamentoId && x.vigente,
    );
    return Promise.resolve(p ? InMemoryPagamentoRepository.copia(p) : null);
  }
}
