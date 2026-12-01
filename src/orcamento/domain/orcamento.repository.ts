import type { Orcamento, OrcamentoStatus } from './orcamento.entity';

// Porta de persistência. Classe abstrata para servir de token de DI.
export abstract class OrcamentoRepository {
  // Cria (ou regrava) o orçamento. Lança `OrcamentoAtivoExistenteError` se a
  // OS já tem outro orçamento ativo.
  abstract salvar(orcamento: Orcamento): Promise<void>;
  // Compare-and-set: grava status/motivo/token só se o orçamento ainda está
  // em `statusEsperado` no banco. Devolve false se outro processo mudou antes.
  abstract atualizar(
    orcamento: Orcamento,
    statusEsperado: OrcamentoStatus,
  ): Promise<boolean>;
  abstract buscarPorId(id: string): Promise<Orcamento | null>;
  abstract buscarPorToken(token: string): Promise<Orcamento | null>;
  // Orçamento que ocupa a OS (PENDENTE_APROVACAO ou APROVADO), se houver.
  abstract buscarAtivoPorOsId(osId: string): Promise<Orcamento | null>;
  abstract listar(filtro: { osId?: string }): Promise<Orcamento[]>;
}
