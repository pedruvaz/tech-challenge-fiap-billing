import { Injectable, Logger } from '@nestjs/common';
import {
  NotificadorDeOrcamento,
  type PedidoDeAprovacao,
} from '../../application/ports/notificador-de-orcamento';

export function mascararToken(link: string): string {
  return link.replace(/([?&]token=)[^&]*/, '$1***');
}

// Default (sem RESEND_API_KEY): só registra no log o que seria enviado.
@Injectable()
export class LogNotificador extends NotificadorDeOrcamento {
  private readonly logger = new Logger(LogNotificador.name);

  enviarParaAprovacao({
    orcamento,
    linkAprovar,
    linkRecusar,
  }: PedidoDeAprovacao): Promise<void> {
    // Não loga o token (credencial do cliente): links com o token mascarado.
    this.logger.log(
      `E-mail (simulado) para ${orcamento.clienteEmail}: orçamento ${orcamento.id} da OS ${orcamento.osId}. Aprovar: ${mascararToken(linkAprovar)} | Recusar: ${mascararToken(linkRecusar)}`,
    );
    return Promise.resolve();
  }
}
