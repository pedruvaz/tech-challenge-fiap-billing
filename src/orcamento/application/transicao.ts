import type { Orcamento, OrcamentoStatus } from '../domain/orcamento.entity';
import { TransicaoInvalidaError } from '../domain/orcamento.errors';
import type { OrcamentoRepository } from '../domain/orcamento.repository';

// Grava a transição de forma condicional (compare-and-set no banco): se outro
// processo mudou o status depois da leitura, nada é gravado e a mesma
// TransicaoInvalidaError de uma transição inválida é lançada (HTTP 409 /
// orcamento-falhou). Quem chama só publica no outbox depois disto.
export async function persistirTransicao(
  repo: OrcamentoRepository,
  orcamento: Orcamento,
  statusAnterior: OrcamentoStatus,
  acao: string,
): Promise<void> {
  if (await repo.atualizar(orcamento, statusAnterior)) return;
  const atual = await repo.buscarPorId(orcamento.id);
  throw new TransicaoInvalidaError(atual?.status ?? statusAnterior, acao);
}
