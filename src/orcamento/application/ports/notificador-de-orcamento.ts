import type { Orcamento } from '../../domain/orcamento.entity';

export type PedidoDeAprovacao = {
  orcamento: Orcamento;
  linkAprovar: string;
  linkRecusar: string;
};

// Porta de notificação do cliente (e-mail com os links de aprovar/recusar).
export abstract class NotificadorDeOrcamento {
  abstract enviarParaAprovacao(pedido: PedidoDeAprovacao): Promise<void>;
}

// Base pública da API usada nos links enviados ao cliente.
export const APROVACAO_BASE_URL = 'APROVACAO_BASE_URL';
