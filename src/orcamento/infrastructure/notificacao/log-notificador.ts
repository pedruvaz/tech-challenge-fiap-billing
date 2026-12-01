import { Injectable, Logger } from '@nestjs/common';
import {
  NotificadorDeOrcamento,
  type PedidoDeAprovacao,
} from '../../application/ports/notificador-de-orcamento';

// Default (sem RESEND_API_KEY): só registra no log o que seria enviado.
@Injectable()
export class LogNotificador extends NotificadorDeOrcamento {
  private readonly logger = new Logger(LogNotificador.name);

  enviarParaAprovacao({
    orcamento,
    linkAprovar,
    linkRecusar,
  }: PedidoDeAprovacao): Promise<void> {
    this.logger.log(
      `E-mail (simulado) para ${orcamento.clienteEmail}: orçamento ${orcamento.id} da OS ${orcamento.osId}. Aprovar: ${linkAprovar} | Recusar: ${linkRecusar}`,
    );
    return Promise.resolve();
  }
}
