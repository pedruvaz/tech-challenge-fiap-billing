import { Injectable } from '@nestjs/common';
import type { Orcamento } from '../../domain/orcamento.entity';
import { OrcamentoNaoEncontradoError } from '../../domain/orcamento.errors';
import { OrcamentoRepository } from '../../domain/orcamento.repository';
import { buscarPorTokenValido } from '../token-aprovacao';

@Injectable()
export class ConsultarOrcamentoUseCase {
  constructor(private readonly repo: OrcamentoRepository) {}

  async porId(id: string): Promise<Orcamento> {
    const orcamento = await this.repo.buscarPorId(id);
    if (!orcamento) throw new OrcamentoNaoEncontradoError(id);
    return orcamento;
  }

  listar(filtro: { osId?: string } = {}): Promise<Orcamento[]> {
    return this.repo.listar(filtro);
  }

  // Usado pela página de confirmação do link enviado ao cliente.
  porToken(token: string, agora?: Date): Promise<Orcamento> {
    return buscarPorTokenValido(this.repo, token, agora);
  }
}
