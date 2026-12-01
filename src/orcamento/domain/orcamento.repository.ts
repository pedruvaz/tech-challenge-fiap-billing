import type { Orcamento } from './orcamento.entity';

// Porta de persistência. Classe abstrata para servir de token de DI.
export abstract class OrcamentoRepository {
  abstract salvar(orcamento: Orcamento): Promise<void>;
  abstract buscarPorId(id: string): Promise<Orcamento | null>;
  abstract buscarPorToken(token: string): Promise<Orcamento | null>;
  // Orçamento que ocupa a OS (PENDENTE_APROVACAO ou APROVADO), se houver.
  abstract buscarAtivoPorOsId(osId: string): Promise<Orcamento | null>;
  abstract listar(filtro: { osId?: string }): Promise<Orcamento[]>;
}
