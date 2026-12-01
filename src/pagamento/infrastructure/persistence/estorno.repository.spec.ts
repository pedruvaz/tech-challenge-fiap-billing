import type { PrismaService } from '../../../prisma/prisma.service';
import { Estorno } from '../../domain/estorno.entity';
import { InMemoryEstornoRepository } from './in-memory-estorno.repository';
import { PrismaEstornoRepository } from './prisma-estorno.repository';

const estorno = Estorno.registrar({
  pagamentoId: 'pag-1',
  valorCentavos: 20000,
  mercadoPagoRefundId: 'ref-1',
});

describe('PrismaEstornoRepository', () => {
  function setup() {
    const client = {
      estorno: {
        create: jest.fn().mockResolvedValue(undefined),
        findUnique: jest.fn(),
      },
    };
    return {
      client,
      repo: new PrismaEstornoRepository({ client } as unknown as PrismaService),
    };
  }

  it('salvar cria o registro', async () => {
    const { repo, client } = setup();
    await repo.salvar(estorno);
    expect(client.estorno.create).toHaveBeenCalledWith({
      data: {
        id: estorno.id,
        pagamentoId: 'pag-1',
        valorCentavos: 20000,
        mercadoPagoRefundId: 'ref-1',
        criadoEm: estorno.criadoEm,
      },
    });
  });

  it('buscarPorPagamentoId reconstitui ou devolve null', async () => {
    const { repo, client } = setup();
    client.estorno.findUnique.mockResolvedValueOnce({
      id: estorno.id,
      pagamentoId: 'pag-1',
      valorCentavos: 20000,
      mercadoPagoRefundId: 'ref-1',
      criadoEm: estorno.criadoEm,
    });
    expect(
      (await repo.buscarPorPagamentoId('pag-1'))?.mercadoPagoRefundId,
    ).toBe('ref-1');
    client.estorno.findUnique.mockResolvedValueOnce(null);
    expect(await repo.buscarPorPagamentoId('x')).toBeNull();
  });
});

describe('InMemoryEstornoRepository', () => {
  it('guarda por pagamento', async () => {
    const repo = new InMemoryEstornoRepository();
    await repo.salvar(estorno);
    expect((await repo.buscarPorPagamentoId('pag-1'))?.id).toBe(estorno.id);
    expect(await repo.buscarPorPagamentoId('outro')).toBeNull();
  });
});
