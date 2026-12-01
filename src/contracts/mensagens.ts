// PROPOSTA do Billing, pendente de validação no KAN-84 (contrato de mensagens
// da saga). Este é o ÚNICO lugar com nomes de fila, tipos de mensagem e
// formatos de payload: ajustar o contrato é mexer só aqui (e em
// docs/contrato-mensagens.md). Valores monetários em centavos (inteiro).

export const FILAS = {
  comandos: 'billing.commands',
  respostas: 'orchestrator.replies',
} as const;

export const COMANDOS = {
  gerarOrcamento: 'billing.gerar-orcamento',
  cancelarOrcamento: 'billing.cancelar-orcamento',
  cobrar: 'billing.cobrar',
  estornarPagamento: 'billing.estornar-pagamento',
} as const;

export const RESPOSTAS = {
  orcamentoGerado: 'billing.orcamento-gerado',
  orcamentoAprovado: 'billing.orcamento-aprovado',
  orcamentoRecusado: 'billing.orcamento-recusado',
  orcamentoCancelado: 'billing.orcamento-cancelado',
  orcamentoFalhou: 'billing.orcamento-falhou',
  cobrancaCriada: 'billing.cobranca-criada',
  cobrancaFalhou: 'billing.cobranca-falhou',
  pagamentoConfirmado: 'billing.pagamento-confirmado',
  pagamentoRecusado: 'billing.pagamento-recusado',
  pagamentoEstornado: 'billing.pagamento-estornado',
  estornoFalhou: 'billing.estorno-falhou',
} as const;

export type TipoItem = 'SERVICO' | 'PECA';

export type ItemPayload = {
  tipo: TipoItem;
  referenciaId: string;
  descricao: string;
  quantidade: number;
  precoUnitarioCentavos: number;
};

// --- Comandos (entrada) ---

export type GerarOrcamentoPayload = {
  osId: string;
  cliente: { nome: string; email: string };
  itens: ItemPayload[];
};

export type CancelarOrcamentoPayload = {
  osId: string;
  motivo?: string;
};

// Só para orçamento APROVADO.
export type CobrarPayload = {
  osId: string;
  orcamentoId: string;
};

// Compensação da saga: estorna o pagamento PAGO da OS.
export type EstornarPagamentoPayload = {
  osId: string;
  motivo?: string;
};

// --- Respostas (saída) ---

export type OrcamentoGeradoPayload = {
  orcamentoId: string;
  osId: string;
  valorTotalCentavos: number;
  itens: ItemPayload[];
};

export type OrcamentoAprovadoPayload = {
  orcamentoId: string;
  osId: string;
  valorTotalCentavos: number;
};

export type OrcamentoRecusadoPayload = {
  orcamentoId: string;
  osId: string;
  motivo?: string;
};

// `orcamentoId` é null quando a OS não tinha orçamento: a compensação é
// trivialmente satisfeita.
export type OrcamentoCanceladoPayload = {
  orcamentoId: string | null;
  osId: string;
};

// `osId` é null quando o payload inválido não trazia uma OS identificável.
export type OrcamentoFalhouPayload = {
  osId: string | null;
  motivo: string;
};

export type CobrancaCriadaPayload = {
  pagamentoId: string;
  osId: string;
  orcamentoId: string;
  valorCentavos: number;
  linkPagamento: string;
};

// `osId`/`orcamentoId` são null quando o payload inválido não os trazia.
export type CobrancaFalhouPayload = {
  osId: string | null;
  orcamentoId: string | null;
  motivo: string;
};

// Publicada quando o webhook do Mercado Pago confirma o pagamento.
export type PagamentoConfirmadoPayload = {
  pagamentoId: string;
  osId: string;
  orcamentoId: string;
  valorCentavos: number;
  mercadoPagoPaymentId: string;
};

export type PagamentoRecusadoPayload = {
  pagamentoId: string;
  osId: string;
  orcamentoId: string;
  motivo: string;
};

// Sem pagamento PAGO a compensação é trivialmente satisfeita:
// `valorEstornadoCentavos` é 0 e `mercadoPagoRefundId` é null (`pagamentoId`
// é null se a OS nunca teve pagamento).
export type PagamentoEstornadoPayload = {
  pagamentoId: string | null;
  osId: string;
  valorEstornadoCentavos: number;
  mercadoPagoRefundId: string | null;
};

// Só para comando inválido; falha do Mercado Pago não gera resposta (vai
// para a DLQ).
export type EstornoFalhouPayload = {
  osId: string | null;
  motivo: string;
};
