import { randomUUID } from 'node:crypto';
import {
  PagamentoInvalidoError,
  TransicaoInvalidaError,
} from './pagamento.errors';

export type PagamentoStatus =
  'PENDENTE' | 'PAGO' | 'RECUSADO' | 'CANCELADO' | 'ESTORNADO';

export type NovoPagamento = {
  // Gerado antes da cobrança no MP (vai como external_reference).
  id?: string;
  osId: string;
  orcamentoId: string;
  valorCentavos: number;
  // Ausente até o Mercado Pago devolver a preferência (ver `definirLink`).
  linkPagamento?: string;
  sagaId: string;
  correlationId: string;
  agora?: Date;
};

export type PagamentoProps = {
  id: string;
  osId: string;
  orcamentoId: string;
  valorCentavos: number;
  status: PagamentoStatus;
  linkPagamento?: string;
  mercadoPagoPaymentId?: string;
  sagaId: string;
  correlationId: string;
  criadoEm: Date;
  atualizadoEm: Date;
};

const MAX_INT32 = 2_147_483_647;

// Entidade pura: sem Nest, sem banco. Estados:
// PENDENTE -> PAGO | RECUSADO | CANCELADO. Aprovação tardia (cliente tentou
// outro cartão na mesma preferência): RECUSADO | CANCELADO -> PAGO.
// PAGO -> ESTORNADO.
export class Pagamento {
  private constructor(private props: PagamentoProps) {}

  static novoId(): string {
    return randomUUID();
  }

  static criar(novo: NovoPagamento): Pagamento {
    if (!novo.osId.trim())
      throw new PagamentoInvalidoError('osId é obrigatório');
    if (!novo.orcamentoId.trim())
      throw new PagamentoInvalidoError('orcamentoId é obrigatório');
    if (
      !Number.isInteger(novo.valorCentavos) ||
      novo.valorCentavos < 1 ||
      novo.valorCentavos > MAX_INT32
    ) {
      throw new PagamentoInvalidoError(
        'O valor a cobrar deve ser inteiro (centavos) e maior que zero',
      );
    }
    if (novo.linkPagamento !== undefined && !novo.linkPagamento.trim())
      throw new PagamentoInvalidoError('linkPagamento não pode ser vazio');
    const agora = novo.agora ?? new Date();
    return new Pagamento({
      id: novo.id ?? Pagamento.novoId(),
      osId: novo.osId,
      orcamentoId: novo.orcamentoId,
      valorCentavos: novo.valorCentavos,
      status: 'PENDENTE',
      linkPagamento: novo.linkPagamento,
      sagaId: novo.sagaId,
      correlationId: novo.correlationId,
      criadoEm: agora,
      atualizadoEm: agora,
    });
  }

  static reconstituir(props: PagamentoProps): Pagamento {
    return new Pagamento({ ...props });
  }

  get id() {
    return this.props.id;
  }
  get osId() {
    return this.props.osId;
  }
  get orcamentoId() {
    return this.props.orcamentoId;
  }
  get valorCentavos() {
    return this.props.valorCentavos;
  }
  get status() {
    return this.props.status;
  }
  get linkPagamento() {
    return this.props.linkPagamento;
  }
  get mercadoPagoPaymentId() {
    return this.props.mercadoPagoPaymentId;
  }
  get sagaId() {
    return this.props.sagaId;
  }
  get correlationId() {
    return this.props.correlationId;
  }
  get criadoEm() {
    return this.props.criadoEm;
  }
  get atualizadoEm() {
    return this.props.atualizadoEm;
  }

  // Vigente = ocupa o orçamento: aguardando ou já pago.
  get vigente(): boolean {
    return this.status === 'PENDENTE' || this.status === 'PAGO';
  }

  get pendente(): boolean {
    return this.status === 'PENDENTE';
  }

  get cancelado(): boolean {
    return this.status === 'CANCELADO';
  }

  // Guarda o link do Checkout Pro depois de criada a preferência no MP.
  definirLink(linkPagamento: string, agora: Date = new Date()): void {
    if (!linkPagamento.trim())
      throw new PagamentoInvalidoError('linkPagamento é obrigatório');
    this.props.linkPagamento = linkPagamento;
    this.props.atualizadoEm = agora;
  }

  // Aceita também RECUSADO/CANCELADO: o MP pode aprovar depois (outro cartão
  // na mesma preferência).
  confirmar(mercadoPagoPaymentId: string, agora: Date = new Date()): void {
    if (this.status === 'PAGO' || this.status === 'ESTORNADO') {
      throw new TransicaoInvalidaError(this.status, 'confirmar');
    }
    this.props.mercadoPagoPaymentId = mercadoPagoPaymentId;
    this.mudar('PAGO', agora);
  }

  recusar(agora: Date = new Date()): void {
    this.exigirPendente('recusar');
    this.mudar('RECUSADO', agora);
  }

  // Pagamento ainda não pago que deixa de valer (compensação da saga).
  cancelar(agora: Date = new Date()): void {
    this.exigirPendente('cancelar');
    this.mudar('CANCELADO', agora);
  }

  estornar(agora: Date = new Date()): void {
    if (this.status !== 'PAGO') {
      throw new TransicaoInvalidaError(this.status, 'estornar');
    }
    this.mudar('ESTORNADO', agora);
  }

  private exigirPendente(acao: string): void {
    if (this.status !== 'PENDENTE') {
      throw new TransicaoInvalidaError(this.status, acao);
    }
  }

  private mudar(status: PagamentoStatus, agora: Date): void {
    this.props.status = status;
    this.props.atualizadoEm = agora;
  }
}
