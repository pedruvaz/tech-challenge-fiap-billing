export type DecisaoDoGateway = 'PAGO' | 'RECUSADO' | null;

// Status do Mercado Pago -> efeito no Pagamento. `null`: ainda não decide
// nada (pending, in_process, authorized, refunded...).
export function decidirPeloStatus(statusMercadoPago: string): DecisaoDoGateway {
  if (statusMercadoPago === 'approved') return 'PAGO';
  if (statusMercadoPago === 'rejected' || statusMercadoPago === 'cancelled') {
    return 'RECUSADO';
  }
  return null;
}
