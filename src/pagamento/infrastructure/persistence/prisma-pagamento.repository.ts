import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { Pagamento } from '../../domain/pagamento.entity';
import { PagamentoRepository } from '../../domain/pagamento.repository';

type PagamentoRow = Prisma.PagamentoGetPayload<object>;

@Injectable()
export class PrismaPagamentoRepository extends PagamentoRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async salvar(p: Pagamento): Promise<void> {
    await this.prisma.client.pagamento.upsert({
      where: { id: p.id },
      create: {
        id: p.id,
        osId: p.osId,
        orcamentoId: p.orcamentoId,
        valorCentavos: p.valorCentavos,
        status: p.status,
        linkPagamento: p.linkPagamento,
        mercadoPagoPaymentId: p.mercadoPagoPaymentId ?? null,
        sagaId: p.sagaId,
        correlationId: p.correlationId,
        criadoEm: p.criadoEm,
      },
      update: {
        status: p.status,
        mercadoPagoPaymentId: p.mercadoPagoPaymentId ?? null,
      },
    });
  }

  async buscarPorId(id: string): Promise<Pagamento | null> {
    const row = await this.prisma.client.pagamento.findUnique({
      where: { id },
    });
    return row ? this.paraDominio(row) : null;
  }

  async buscarPorOsId(osId: string): Promise<Pagamento[]> {
    const rows = await this.prisma.client.pagamento.findMany({
      where: { osId },
      orderBy: { criadoEm: 'desc' },
    });
    return rows.map((row) => this.paraDominio(row));
  }

  async buscarVigentePorOrcamentoId(
    orcamentoId: string,
  ): Promise<Pagamento | null> {
    const row = await this.prisma.client.pagamento.findFirst({
      where: { orcamentoId, status: { in: ['PENDENTE', 'PAGO'] } },
    });
    return row ? this.paraDominio(row) : null;
  }

  private paraDominio(row: PagamentoRow): Pagamento {
    return Pagamento.reconstituir({
      id: row.id,
      osId: row.osId,
      orcamentoId: row.orcamentoId,
      valorCentavos: row.valorCentavos,
      status: row.status,
      linkPagamento: row.linkPagamento,
      mercadoPagoPaymentId: row.mercadoPagoPaymentId ?? undefined,
      sagaId: row.sagaId,
      correlationId: row.correlationId,
      criadoEm: row.criadoEm,
      atualizadoEm: row.atualizadoEm,
    });
  }
}
