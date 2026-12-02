import type { Pagamento } from './pagamento.entity';

// Porta de persistência. Classe abstrata para servir de token de DI.
export abstract class PagamentoRepository {
  // Cria ou regrava. Lança `PagamentoVigenteExistenteError` se o orçamento já
  // tem outro pagamento vigente (PENDENTE ou PAGO).
  abstract salvar(pagamento: Pagamento): Promise<void>;
  abstract buscarPorId(id: string): Promise<Pagamento | null>;
  abstract buscarPorOsId(osId: string): Promise<Pagamento[]>;
  // Pagamento vigente (PENDENTE ou PAGO) do orçamento, se houver.
  abstract buscarVigentePorOrcamentoId(
    orcamentoId: string,
  ): Promise<Pagamento | null>;
}
