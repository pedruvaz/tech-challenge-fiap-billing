import { Injectable } from '@nestjs/common';
import { Orcamento, type OrcamentoStatus } from '../../domain/orcamento.entity';
import { OrcamentoAtivoExistenteError } from '../../domain/orcamento.errors';
import { OrcamentoRepository } from '../../domain/orcamento.repository';

// Usado sem DATABASE_URL (dev e testes). Guarda cópias para não vazar
// referências mutáveis entre quem salva e quem lê.
@Injectable()
export class InMemoryOrcamentoRepository extends OrcamentoRepository {
  private readonly porId = new Map<string, Orcamento>();

  private static copia(o: Orcamento): Orcamento {
    return Orcamento.reconstituir({
      id: o.id,
      osId: o.osId,
      clienteNome: o.clienteNome,
      clienteEmail: o.clienteEmail,
      itens: [...o.itens],
      valorTotalCentavos: o.valorTotalCentavos,
      status: o.status,
      motivoRecusa: o.motivoRecusa,
      tokenAprovacao: o.tokenAprovacao,
      tokenExpiraEm: o.tokenExpiraEm,
      sagaId: o.sagaId,
      correlationId: o.correlationId,
      criadoEm: o.criadoEm,
      atualizadoEm: o.atualizadoEm,
    });
  }

  private todos(): Orcamento[] {
    return [...this.porId.values()];
  }

  salvar(orcamento: Orcamento): Promise<void> {
    // Mesma regra do índice único parcial: um ativo por OS.
    const conflito =
      orcamento.ativo &&
      this.todos().some(
        (o) => o.osId === orcamento.osId && o.ativo && o.id !== orcamento.id,
      );
    if (conflito) {
      return Promise.reject(new OrcamentoAtivoExistenteError(orcamento.osId));
    }
    this.porId.set(orcamento.id, InMemoryOrcamentoRepository.copia(orcamento));
    return Promise.resolve();
  }

  atualizar(
    orcamento: Orcamento,
    statusEsperado: OrcamentoStatus,
  ): Promise<boolean> {
    const atual = this.porId.get(orcamento.id);
    if (atual?.status !== statusEsperado) return Promise.resolve(false);
    this.porId.set(orcamento.id, InMemoryOrcamentoRepository.copia(orcamento));
    return Promise.resolve(true);
  }

  buscarPorId(id: string): Promise<Orcamento | null> {
    const o = this.porId.get(id);
    return Promise.resolve(o ? InMemoryOrcamentoRepository.copia(o) : null);
  }

  buscarPorToken(token: string): Promise<Orcamento | null> {
    const o = this.todos().find((x) => x.tokenAprovacao === token);
    return Promise.resolve(o ? InMemoryOrcamentoRepository.copia(o) : null);
  }

  buscarAtivoPorOsId(osId: string): Promise<Orcamento | null> {
    const o = this.todos().find((x) => x.osId === osId && x.ativo);
    return Promise.resolve(o ? InMemoryOrcamentoRepository.copia(o) : null);
  }

  listar(filtro: { osId?: string }): Promise<Orcamento[]> {
    return Promise.resolve(
      this.todos()
        .filter((o) => !filtro.osId || o.osId === filtro.osId)
        .sort((a, b) => b.criadoEm.getTime() - a.criadoEm.getTime())
        .map((o) => InMemoryOrcamentoRepository.copia(o)),
    );
  }
}
