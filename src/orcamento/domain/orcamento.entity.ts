import { randomBytes, randomUUID } from 'node:crypto';
import type { TipoItem } from '../../contracts/mensagens';
import {
  OrcamentoInvalidoError,
  TransicaoInvalidaError,
} from './orcamento.errors';

export type OrcamentoStatus =
  'PENDENTE_APROVACAO' | 'APROVADO' | 'RECUSADO' | 'CANCELADO';

export type ItemOrcamento = {
  tipo: TipoItem;
  referenciaId: string;
  descricao: string;
  quantidade: number;
  precoUnitarioCentavos: number;
};

export type NovoOrcamento = {
  osId: string;
  clienteNome: string;
  clienteEmail: string;
  itens: ItemOrcamento[];
  sagaId: string;
  correlationId: string;
  agora?: Date;
};

export type OrcamentoProps = {
  id: string;
  osId: string;
  clienteNome: string;
  clienteEmail: string;
  itens: ItemOrcamento[];
  valorTotalCentavos: number;
  status: OrcamentoStatus;
  motivoRecusa?: string;
  tokenAprovacao: string;
  tokenExpiraEm: Date;
  sagaId: string;
  correlationId: string;
  criadoEm: Date;
  atualizadoEm: Date;
};

export const VALIDADE_TOKEN_DIAS = 7;
const MAX_INT32 = 2_147_483_647;

// Entidade pura: sem Nest, sem banco. Estados:
// PENDENTE_APROVACAO -> APROVADO | RECUSADO | CANCELADO, e APROVADO -> CANCELADO.
export class Orcamento {
  private constructor(private props: OrcamentoProps) {}

  static gerar(novo: NovoOrcamento): Orcamento {
    if (!novo.osId.trim())
      throw new OrcamentoInvalidoError('osId é obrigatório');
    if (novo.itens.length === 0) {
      throw new OrcamentoInvalidoError(
        'O orçamento precisa de ao menos um item',
      );
    }
    novo.itens.forEach((item, i) => {
      if (!Number.isInteger(item.quantidade) || item.quantidade < 1) {
        throw new OrcamentoInvalidoError(
          `Item ${i}: quantidade deve ser inteira e maior que zero`,
        );
      }
      if (
        !Number.isInteger(item.precoUnitarioCentavos) ||
        item.precoUnitarioCentavos < 0
      ) {
        throw new OrcamentoInvalidoError(
          `Item ${i}: preço deve ser inteiro (centavos) e não negativo`,
        );
      }
    });
    const total = Orcamento.somar(novo.itens);
    if (total > MAX_INT32) {
      throw new OrcamentoInvalidoError('Valor total acima do limite suportado');
    }
    const agora = novo.agora ?? new Date();
    const expira = new Date(agora);
    expira.setDate(expira.getDate() + VALIDADE_TOKEN_DIAS);
    return new Orcamento({
      id: randomUUID(),
      osId: novo.osId,
      clienteNome: novo.clienteNome,
      clienteEmail: novo.clienteEmail,
      itens: novo.itens.map((i) => ({ ...i })),
      valorTotalCentavos: total,
      status: 'PENDENTE_APROVACAO',
      tokenAprovacao: randomBytes(32).toString('base64url'),
      tokenExpiraEm: expira,
      sagaId: novo.sagaId,
      correlationId: novo.correlationId,
      criadoEm: agora,
      atualizadoEm: agora,
    });
  }

  static reconstituir(props: OrcamentoProps): Orcamento {
    return new Orcamento({
      ...props,
      itens: props.itens.map((i) => ({ ...i })),
    });
  }

  private static somar(itens: ItemOrcamento[]): number {
    return itens.reduce(
      (acc, i) => acc + i.quantidade * i.precoUnitarioCentavos,
      0,
    );
  }

  get id() {
    return this.props.id;
  }
  get osId() {
    return this.props.osId;
  }
  get clienteNome() {
    return this.props.clienteNome;
  }
  get clienteEmail() {
    return this.props.clienteEmail;
  }
  get itens(): readonly ItemOrcamento[] {
    return this.props.itens;
  }
  get valorTotalCentavos() {
    return this.props.valorTotalCentavos;
  }
  get status() {
    return this.props.status;
  }
  get motivoRecusa() {
    return this.props.motivoRecusa;
  }
  get tokenAprovacao() {
    return this.props.tokenAprovacao;
  }
  get tokenExpiraEm() {
    return this.props.tokenExpiraEm;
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

  // Ativo = ocupa a OS: ainda pendente ou já aprovado.
  get ativo(): boolean {
    return this.status === 'PENDENTE_APROVACAO' || this.status === 'APROVADO';
  }

  tokenExpirado(agora: Date = new Date()): boolean {
    return this.props.tokenExpiraEm.getTime() < agora.getTime();
  }

  aprovar(agora: Date = new Date()): void {
    this.exigirPendente('aprovar');
    this.mudar('APROVADO', agora);
  }

  recusar(motivo: string | undefined, agora: Date = new Date()): void {
    this.exigirPendente('recusar');
    this.props.motivoRecusa = motivo?.trim() || undefined;
    this.mudar('RECUSADO', agora);
  }

  // Idempotente: devolve false (sem mudança) se já estava cancelado.
  cancelar(agora: Date = new Date()): boolean {
    if (this.status === 'CANCELADO') return false;
    if (this.status === 'RECUSADO')
      throw new TransicaoInvalidaError(this.status, 'cancelar');
    this.mudar('CANCELADO', agora);
    return true;
  }

  private exigirPendente(acao: string): void {
    if (this.status !== 'PENDENTE_APROVACAO') {
      throw new TransicaoInvalidaError(this.status, acao);
    }
  }

  private mudar(status: OrcamentoStatus, agora: Date): void {
    this.props.status = status;
    this.props.atualizadoEm = agora;
  }
}
