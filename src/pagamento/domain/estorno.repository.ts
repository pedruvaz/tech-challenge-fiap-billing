import type { Estorno } from './estorno.entity';

// Porta de persistência. Classe abstrata para servir de token de DI.
export abstract class EstornoRepository {
  abstract salvar(estorno: Estorno): Promise<void>;
  abstract buscarPorPagamentoId(pagamentoId: string): Promise<Estorno | null>;
}
