import { Injectable } from '@nestjs/common';
import {
  RESPOSTAS,
  type CancelarOrcamentoPayload,
  type OrcamentoCanceladoPayload,
} from '../../../contracts/mensagens';
import { OutboxStore } from '../../../messaging/outbox/outbox.store';
import { OrcamentoRepository } from '../../domain/orcamento.repository';
import { UnitOfWork } from '../ports/unit-of-work';
import { persistirTransicao } from '../transicao';
import { responder, type ContextoSaga } from '../resposta';

export type CancelarOrcamentoInput = CancelarOrcamentoPayload & ContextoSaga;

// Compensação da saga. Idempotente: repetir o comando só responde de novo.
// Um orçamento APROVADO é só marcado CANCELADO; o estorno do pagamento é
// assunto do KAN-102.
@Injectable()
export class CancelarOrcamentoUseCase {
  constructor(
    private readonly repo: OrcamentoRepository,
    private readonly outbox: OutboxStore,
    private readonly uow: UnitOfWork,
  ) {}

  executar(input: CancelarOrcamentoInput): Promise<void> {
    return this.uow.run(async () => {
      const orcamentos = await this.repo.listar({ osId: input.osId });
      // Prioriza o ativo; depois um já cancelado; por fim o mais recente
      // (RECUSADO: cancelar é no-op, a compensação já está satisfeita).
      const alvo =
        orcamentos.find((o) => o.ativo) ??
        orcamentos.find((o) => o.status === 'CANCELADO') ??
        orcamentos[0];

      if (alvo) {
        const anterior = alvo.status;
        if (alvo.cancelar()) {
          await persistirTransicao(this.repo, alvo, anterior, 'cancelar');
        }
      }

      await responder<OrcamentoCanceladoPayload>(
        this.outbox,
        RESPOSTAS.orcamentoCancelado,
        { orcamentoId: alvo?.id ?? null, osId: input.osId },
        input,
      );
    });
  }
}
