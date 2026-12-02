import { Injectable } from '@nestjs/common';
import {
  RESPOSTAS,
  type CancelarOrcamentoPayload,
  type OrcamentoCanceladoPayload,
} from '../../../contracts/mensagens';
import { OutboxStore } from '../../../messaging/outbox/outbox.store';
import { TransicaoInvalidaError } from '../../domain/orcamento.errors';
import { OrcamentoRepository } from '../../domain/orcamento.repository';
import { UnitOfWork } from '../ports/unit-of-work';
import { persistirTransicao } from '../transicao';
import { responder, type ContextoSaga } from '../resposta';

export type CancelarOrcamentoInput = CancelarOrcamentoPayload & ContextoSaga;

// Compensação da saga. Idempotente: repetir o comando só responde de novo.
// Um orçamento APROVADO é só marcado CANCELADO; o estorno do pagamento é
// assunto do KAN-102.
// Se o CAS perde (ex.: o cliente aprovou no meio), relê e tenta de novo, em
// transação nova: APROVADO pode ser cancelado e RECUSADO/CANCELADO já estão
// satisfeitos, então a segunda leitura converge.
const MAX_TENTATIVAS = 2;

@Injectable()
export class CancelarOrcamentoUseCase {
  constructor(
    private readonly repo: OrcamentoRepository,
    private readonly outbox: OutboxStore,
    private readonly uow: UnitOfWork,
  ) {}

  async executar(input: CancelarOrcamentoInput): Promise<void> {
    for (let tentativa = 1; ; tentativa++) {
      try {
        await this.tentar(input);
        return;
      } catch (erro) {
        if (!(erro instanceof TransicaoInvalidaError)) throw erro;
        if (tentativa >= MAX_TENTATIVAS) throw erro;
      }
    }
  }

  private tentar(input: CancelarOrcamentoInput): Promise<void> {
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
