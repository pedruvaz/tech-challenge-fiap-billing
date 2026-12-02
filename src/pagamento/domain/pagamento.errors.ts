export type PagamentoErrorCode =
  | 'PAGAMENTO_INVALIDO'
  | 'TRANSICAO_INVALIDA'
  | 'ORCAMENTO_NAO_ENCONTRADO'
  | 'ORCAMENTO_NAO_APROVADO'
  | 'PAGAMENTO_VIGENTE_EXISTENTE';

// Erros de regra de negócio: viram `billing.cobranca-falhou` (não vão para a
// DLQ). Falhas de infraestrutura (MP, banco) usam outros tipos de erro.
export class PagamentoError extends Error {
  constructor(
    readonly code: PagamentoErrorCode,
    message: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class PagamentoInvalidoError extends PagamentoError {
  constructor(message: string) {
    super('PAGAMENTO_INVALIDO', message);
  }
}

export class TransicaoInvalidaError extends PagamentoError {
  constructor(statusAtual: string, acao: string) {
    super(
      'TRANSICAO_INVALIDA',
      `Não é possível ${acao} um pagamento com status '${statusAtual}'`,
    );
  }
}

export class OrcamentoNaoEncontradoError extends PagamentoError {
  constructor(orcamentoId: string) {
    super(
      'ORCAMENTO_NAO_ENCONTRADO',
      `Orçamento '${orcamentoId}' não encontrado para esta OS`,
    );
  }
}

export class OrcamentoNaoAprovadoError extends PagamentoError {
  constructor(statusAtual: string) {
    super(
      'ORCAMENTO_NAO_APROVADO',
      `Só é possível cobrar um orçamento APROVADO (status atual: '${statusAtual}')`,
    );
  }
}

// Violação do índice único parcial: o orçamento já tem um pagamento vigente
// (PENDENTE ou PAGO).
export class PagamentoVigenteExistenteError extends PagamentoError {
  constructor(orcamentoId: string) {
    super(
      'PAGAMENTO_VIGENTE_EXISTENTE',
      `O orçamento '${orcamentoId}' já tem um pagamento vigente`,
    );
  }
}
