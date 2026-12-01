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
} as const;

export const RESPOSTAS = {
  orcamentoGerado: 'billing.orcamento-gerado',
  orcamentoAprovado: 'billing.orcamento-aprovado',
  orcamentoRecusado: 'billing.orcamento-recusado',
  orcamentoCancelado: 'billing.orcamento-cancelado',
  orcamentoFalhou: 'billing.orcamento-falhou',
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
