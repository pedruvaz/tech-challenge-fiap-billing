import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { Estorno } from '../../domain/estorno.entity';
import { EstornoRepository } from '../../domain/estorno.repository';

@Injectable()
export class PrismaEstornoRepository extends EstornoRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async salvar(e: Estorno): Promise<void> {
    await this.prisma.client.estorno.create({
      data: {
        id: e.id,
        pagamentoId: e.pagamentoId,
        valorCentavos: e.valorCentavos,
        mercadoPagoRefundId: e.mercadoPagoRefundId,
        criadoEm: e.criadoEm,
      },
    });
  }

  async buscarPorPagamentoId(pagamentoId: string): Promise<Estorno | null> {
    const row = await this.prisma.client.estorno.findUnique({
      where: { pagamentoId },
    });
    return row ? Estorno.reconstituir(row) : null;
  }
}
