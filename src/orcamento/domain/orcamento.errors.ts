export type OrcamentoErrorCode =
  | 'ORCAMENTO_INVALIDO'
  | 'ORCAMENTO_NAO_ENCONTRADO'
  | 'TRANSICAO_INVALIDA'
  | 'ORCAMENTO_ATIVO_EXISTENTE'
  | 'TOKEN_INVALIDO'
  | 'TOKEN_EXPIRADO';

export class OrcamentoError extends Error {
  constructor(
    readonly code: OrcamentoErrorCode,
    message: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class OrcamentoInvalidoError extends OrcamentoError {
  constructor(message: string) {
    super('ORCAMENTO_INVALIDO', message);
  }
}

export class OrcamentoNaoEncontradoError extends OrcamentoError {
  constructor(referencia: string) {
    super(
      'ORCAMENTO_NAO_ENCONTRADO',
      `Orçamento '${referencia}' não encontrado`,
    );
  }
}

export class TransicaoInvalidaError extends OrcamentoError {
  constructor(statusAtual: string, acao: string) {
    super(
      'TRANSICAO_INVALIDA',
      `Não é possível ${acao} um orçamento com status '${statusAtual}'`,
    );
  }
}

export class TokenInvalidoError extends OrcamentoError {
  constructor() {
    super('TOKEN_INVALIDO', 'Token inválido');
  }
}

export class TokenExpiradoError extends OrcamentoError {
  constructor() {
    super('TOKEN_EXPIRADO', 'Link expirado');
  }
}

// Violação do índice único parcial: já existe orçamento ativo para a OS.
export class OrcamentoAtivoExistenteError extends OrcamentoError {
  constructor(osId: string) {
    super(
      'ORCAMENTO_ATIVO_EXISTENTE',
      `A OS '${osId}' já tem um orçamento ativo`,
    );
  }
}
