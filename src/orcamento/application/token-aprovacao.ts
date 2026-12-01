import { Orcamento } from '../domain/orcamento.entity';
import {
  TokenExpiradoError,
  TokenInvalidoError,
} from '../domain/orcamento.errors';
import type { OrcamentoRepository } from '../domain/orcamento.repository';

// Token inexistente: 400; expirado: 410 (mesmo comportamento do fluxo por
// e-mail do app-oficina).
export async function buscarPorTokenValido(
  repo: OrcamentoRepository,
  token: string,
  agora: Date = new Date(),
): Promise<Orcamento> {
  const orcamento = await repo.buscarPorToken(token);
  if (!orcamento) throw new TokenInvalidoError();
  if (orcamento.tokenExpirado(agora)) throw new TokenExpiradoError();
  return orcamento;
}
