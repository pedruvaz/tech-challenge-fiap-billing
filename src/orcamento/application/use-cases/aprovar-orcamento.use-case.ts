import { Injectable } from '@nestjs/common';
import {
  RESPOSTAS,
  type OrcamentoAprovadoPayload,
} from '../../../contracts/mensagens';
import { OutboxStore } from '../../../messaging/outbox/outbox.store';
import type { Orcamento } from '../../domain/orcamento.entity';
import { OrcamentoRepository } from '../../domain/orcamento.repository';
import { UnitOfWork } from '../ports/unit-of-work';
import { persistirTransicao } from '../transicao';
import { responder } from '../resposta';
import { buscarPorTokenValido } from '../token-aprovacao';

export type AprovarOrcamentoInput = { token: string; agora?: Date };

@Injectable()
export class AprovarOrcamentoUseCase {
  constructor(
    private readonly repo: OrcamentoRepository,
    private readonly outbox: OutboxStore,
    private readonly uow: UnitOfWork,
  ) {}

  executar({ token, agora }: AprovarOrcamentoInput): Promise<Orcamento> {
    return this.uow.run(async () => {
      const orcamento = await buscarPorTokenValido(this.repo, token, agora);
      const anterior = orcamento.status;
      orcamento.aprovar(agora);
      await persistirTransicao(this.repo, orcamento, anterior, 'aprovar');
      await responder<OrcamentoAprovadoPayload>(
        this.outbox,
        RESPOSTAS.orcamentoAprovado,
        {
          orcamentoId: orcamento.id,
          osId: orcamento.osId,
          valorTotalCentavos: orcamento.valorTotalCentavos,
        },
        orcamento,
      );
      return orcamento;
    });
  }
}
