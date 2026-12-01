import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { Orcamento } from '../../domain/orcamento.entity';
import { OrcamentoRepository } from '../../domain/orcamento.repository';

type OrcamentoRow = Prisma.OrcamentoGetPayload<{ include: { itens: true } }>;

const INCLUDE = { itens: { orderBy: { posicao: 'asc' } } } as const;

@Injectable()
export class PrismaOrcamentoRepository extends OrcamentoRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async salvar(o: Orcamento): Promise<void> {
    // Itens são imutáveis: só entram na criação. Depois mudam status/motivo.
    await this.prisma.client.orcamento.upsert({
      where: { id: o.id },
      create: {
        id: o.id,
        osId: o.osId,
        clienteNome: o.clienteNome,
        clienteEmail: o.clienteEmail,
        status: o.status,
        valorTotalCentavos: o.valorTotalCentavos,
        motivoRecusa: o.motivoRecusa ?? null,
        tokenAprovacao: o.tokenAprovacao,
        tokenExpiraEm: o.tokenExpiraEm,
        sagaId: o.sagaId,
        correlationId: o.correlationId,
        criadoEm: o.criadoEm,
        itens: {
          create: o.itens.map((item, posicao) => ({ ...item, posicao })),
        },
      },
      update: {
        status: o.status,
        motivoRecusa: o.motivoRecusa ?? null,
      },
    });
  }

  async buscarPorId(id: string): Promise<Orcamento | null> {
    const row = await this.prisma.client.orcamento.findUnique({
      where: { id },
      include: INCLUDE,
    });
    return row ? this.paraDominio(row) : null;
  }

  async buscarPorToken(token: string): Promise<Orcamento | null> {
    const row = await this.prisma.client.orcamento.findUnique({
      where: { tokenAprovacao: token },
      include: INCLUDE,
    });
    return row ? this.paraDominio(row) : null;
  }

  async buscarAtivoPorOsId(osId: string): Promise<Orcamento | null> {
    const row = await this.prisma.client.orcamento.findFirst({
      where: { osId, status: { in: ['PENDENTE_APROVACAO', 'APROVADO'] } },
      include: INCLUDE,
    });
    return row ? this.paraDominio(row) : null;
  }

  async listar(filtro: { osId?: string }): Promise<Orcamento[]> {
    const rows = await this.prisma.client.orcamento.findMany({
      where: filtro.osId ? { osId: filtro.osId } : undefined,
      orderBy: { criadoEm: 'desc' },
      include: INCLUDE,
    });
    return rows.map((row) => this.paraDominio(row));
  }

  private paraDominio(row: OrcamentoRow): Orcamento {
    return Orcamento.reconstituir({
      id: row.id,
      osId: row.osId,
      clienteNome: row.clienteNome,
      clienteEmail: row.clienteEmail,
      itens: row.itens.map((i) => ({
        tipo: i.tipo,
        referenciaId: i.referenciaId,
        descricao: i.descricao,
        quantidade: i.quantidade,
        precoUnitarioCentavos: i.precoUnitarioCentavos,
      })),
      valorTotalCentavos: row.valorTotalCentavos,
      status: row.status,
      motivoRecusa: row.motivoRecusa ?? undefined,
      tokenAprovacao: row.tokenAprovacao,
      tokenExpiraEm: row.tokenExpiraEm,
      sagaId: row.sagaId,
      correlationId: row.correlationId,
      criadoEm: row.criadoEm,
      atualizadoEm: row.atualizadoEm,
    });
  }
}
