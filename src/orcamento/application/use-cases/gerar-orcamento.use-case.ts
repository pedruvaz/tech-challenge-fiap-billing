import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  RESPOSTAS,
  type GerarOrcamentoPayload,
  type OrcamentoGeradoPayload,
} from '../../../contracts/mensagens';
import { errorMessage } from '../../../messaging/error-message';
import { OutboxStore } from '../../../messaging/outbox/outbox.store';
import { Orcamento } from '../../domain/orcamento.entity';
import { OrcamentoRepository } from '../../domain/orcamento.repository';
import {
  APROVACAO_BASE_URL,
  NotificadorDeOrcamento,
} from '../ports/notificador-de-orcamento';
import { UnitOfWork } from '../ports/unit-of-work';
import { responder, type ContextoSaga } from '../resposta';

export type GerarOrcamentoInput = GerarOrcamentoPayload & ContextoSaga;

export type GerarOrcamentoOutput = { orcamento: Orcamento; criado: boolean };

@Injectable()
export class GerarOrcamentoUseCase {
  private readonly logger = new Logger(GerarOrcamentoUseCase.name);

  constructor(
    private readonly repo: OrcamentoRepository,
    private readonly outbox: OutboxStore,
    private readonly uow: UnitOfWork,
    private readonly notificador: NotificadorDeOrcamento,
    @Inject(APROVACAO_BASE_URL) private readonly baseUrl: string,
  ) {}

  async executar(input: GerarOrcamentoInput): Promise<GerarOrcamentoOutput> {
    const resultado = await this.uow.run(async () => {
      // Um orçamento por OS: se já há um ativo, devolve o existente (e
      // responde de novo, para o orquestrador que repetiu o comando).
      const existente = await this.repo.buscarAtivoPorOsId(input.osId);
      const orcamento =
        existente ??
        Orcamento.gerar({
          osId: input.osId,
          clienteNome: input.cliente.nome,
          clienteEmail: input.cliente.email,
          itens: input.itens,
          sagaId: input.sagaId,
          correlationId: input.correlationId,
        });
      if (!existente) await this.repo.salvar(orcamento);

      await responder<OrcamentoGeradoPayload>(
        this.outbox,
        RESPOSTAS.orcamentoGerado,
        {
          orcamentoId: orcamento.id,
          osId: orcamento.osId,
          valorTotalCentavos: orcamento.valorTotalCentavos,
          itens: orcamento.itens.map((i) => ({ ...i })),
        },
        input,
      );
      return { orcamento, criado: !existente };
    });

    // Depois do commit: falha no e-mail não desfaz o orçamento.
    if (resultado.criado) await this.enviarParaAprovacao(resultado.orcamento);
    return resultado;
  }

  private async enviarParaAprovacao(orcamento: Orcamento): Promise<void> {
    const base = `${this.baseUrl}/aprovacao/confirmar?token=${encodeURIComponent(orcamento.tokenAprovacao)}`;
    try {
      await this.notificador.enviarParaAprovacao({
        orcamento,
        linkAprovar: `${base}&acao=aprovar`,
        linkRecusar: `${base}&acao=recusar`,
      });
    } catch (error) {
      this.logger.warn(
        `Orçamento ${orcamento.id} gerado, mas o envio ao cliente falhou: ${errorMessage(error)}`,
      );
    }
  }
}
