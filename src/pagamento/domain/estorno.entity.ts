import { randomUUID } from 'node:crypto';

export type EstornoProps = {
  id: string;
  pagamentoId: string;
  valorCentavos: number;
  // Nulo quando o MP já tinha estornado e só o status foi consultado.
  mercadoPagoRefundId: string | null;
  criadoEm: Date;
};

// Registro do estorno total de um Pagamento (um por pagamento).
export class Estorno {
  private constructor(private readonly props: EstornoProps) {}

  static registrar(novo: {
    pagamentoId: string;
    valorCentavos: number;
    mercadoPagoRefundId: string | null;
    agora?: Date;
  }): Estorno {
    return new Estorno({
      id: randomUUID(),
      pagamentoId: novo.pagamentoId,
      valorCentavos: novo.valorCentavos,
      mercadoPagoRefundId: novo.mercadoPagoRefundId,
      criadoEm: novo.agora ?? new Date(),
    });
  }

  static reconstituir(props: EstornoProps): Estorno {
    return new Estorno({ ...props });
  }

  get id() {
    return this.props.id;
  }
  get pagamentoId() {
    return this.props.pagamentoId;
  }
  get valorCentavos() {
    return this.props.valorCentavos;
  }
  get mercadoPagoRefundId() {
    return this.props.mercadoPagoRefundId;
  }
  get criadoEm() {
    return this.props.criadoEm;
  }
}
