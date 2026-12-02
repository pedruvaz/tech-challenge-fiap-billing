import { Injectable } from '@nestjs/common';
import {
  RESPOSTAS,
  type OrcamentoRecusadoPayload,
} from '../../../contracts/mensagens';
import { OutboxStore } from '../../../messaging/outbox/outbox.store';
import type { Orcamento } from '../../domain/orcamento.entity';
import { OrcamentoRepository } from '../../domain/orcamento.repository';
import { UnitOfWork } from '../ports/unit-of-work';
import { persistirTransicao } from '../transicao';
import { responder } from '../resposta';
import { buscarPorTokenValido } from '../token-aprovacao';

export type RecusarOrcamentoInput = {
  token: string;
  motivo?: string;
  agora?: Date;
};

@Injectable()
export class RecusarOrcamentoUseCase {
  constructor(
    private readonly repo: OrcamentoRepository,
    private readonly outbox: OutboxStore,
    private readonly uow: UnitOfWork,
  ) {}

  executar({
    token,
    motivo,
    agora,
  }: RecusarOrcamentoInput): Promise<Orcamento> {
    return this.uow.run(async () => {
      const orcamento = await buscarPorTokenValido(this.repo, token, agora);
      const anterior = orcamento.status;
      orcamento.recusar(motivo, agora);
      await persistirTransicao(this.repo, orcamento, anterior, 'recusar');
      await responder<OrcamentoRecusadoPayload>(
        this.outbox,
        RESPOSTAS.orcamentoRecusado,
        {
          orcamentoId: orcamento.id,
          osId: orcamento.osId,
          motivo: orcamento.motivoRecusa,
        },
        orcamento,
      );
      return orcamento;
    });
  }
}
