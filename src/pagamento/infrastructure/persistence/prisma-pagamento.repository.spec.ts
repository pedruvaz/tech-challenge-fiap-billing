import type { PrismaService } from '../../../prisma/prisma.service';
import { novoPagamento } from '../../testing/helpers';
import { PagamentoVigenteExistenteError } from '../../domain/pagamento.errors';
import { PrismaPagamentoRepository } from './prisma-pagamento.repository';

function setup() {
  const client = {
    pagamento: {
      upsert: jest.fn().mockResolvedValue(undefined),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
  };
  const prisma = { client } as unknown as PrismaService;
  return { client, repo: new PrismaPagamentoRepository(prisma) };
}

function row(p = novoPagamento()) {
  return {
    id: p.id,
    osId: p.osId,
    orcamentoId: p.orcamentoId,
    valorCentavos: p.valorCentavos,
    status: p.status,
    linkPagamento: p.linkPagamento ?? null,
    mercadoPagoPaymentId: null,
    sagaId: p.sagaId,
    correlationId: p.correlationId,
    criadoEm: p.criadoEm,
    atualizadoEm: p.atualizadoEm,
  };
}

describe('PrismaPagamentoRepository', () => {
  it('salvar faz upsert: tudo na criação, status e id do MP na atualização', async () => {
    const { repo, client } = setup();
    const p = novoPagamento();
    p.confirmar('555');
    await repo.salvar(p);
    const arg = client.pagamento.upsert.mock.calls[0][0] as {
      where: unknown;
      create: Record<string, unknown>;
      update: Record<string, unknown>;
    };
    expect(arg.where).toEqual({ id: p.id });
    expect(arg.create).toMatchObject({
      id: p.id,
      status: 'PAGO',
      sagaId: 'saga-1',
      mercadoPagoPaymentId: '555',
    });
    expect(arg.update).toEqual({
      status: 'PAGO',
      linkPagamento: 'https://mp.test/checkout',
      mercadoPagoPaymentId: '555',
    });
  });

  it('salvar sem link grava null e depois atualiza o link', async () => {
    const { repo, client } = setup();
    const p = novoPagamento({ linkPagamento: undefined });
    await repo.salvar(p);
    p.definirLink('https://mp.test/novo');
    await repo.salvar(p);
    const [primeira, segunda] = client.pagamento.upsert.mock.calls as [
      [{ create: { linkPagamento: unknown } }],
      [{ update: { linkPagamento: unknown } }],
    ];
    expect(primeira[0].create.linkPagamento).toBeNull();
    expect(segunda[0].update.linkPagamento).toBe('https://mp.test/novo');
  });

  it('violação de unicidade (P2002) vira PagamentoVigenteExistenteError', async () => {
    const { repo, client } = setup();
    client.pagamento.upsert.mockRejectedValueOnce({ code: 'P2002' });
    await expect(repo.salvar(novoPagamento())).rejects.toBeInstanceOf(
      PagamentoVigenteExistenteError,
    );
    const outro = new Error('banco fora');
    client.pagamento.upsert.mockRejectedValueOnce(outro);
    await expect(repo.salvar(novoPagamento())).rejects.toBe(outro);
  });

  it('salvar sem id do MP grava null', async () => {
    const { repo, client } = setup();
    await repo.salvar(novoPagamento());
    const arg = client.pagamento.upsert.mock.calls[0][0] as {
      create: { mercadoPagoPaymentId: unknown };
    };
    expect(arg.create.mercadoPagoPaymentId).toBeNull();
  });

  it('buscarPorId reconstitui ou devolve null', async () => {
    const { repo, client } = setup();
    const r = row();
    client.pagamento.findUnique.mockResolvedValueOnce({
      ...r,
      mercadoPagoPaymentId: '9',
    });
    const p = await repo.buscarPorId(r.id);
    expect(p?.id).toBe(r.id);
    expect(p?.mercadoPagoPaymentId).toBe('9');
    client.pagamento.findUnique.mockResolvedValueOnce(null);
    expect(await repo.buscarPorId('x')).toBeNull();
  });

  it('buscarVigentePorOrcamentoId filtra PENDENTE e PAGO', async () => {
    const { repo, client } = setup();
    client.pagamento.findFirst.mockResolvedValueOnce(row());
    expect(await repo.buscarVigentePorOrcamentoId('orc-1')).not.toBeNull();
    expect(client.pagamento.findFirst).toHaveBeenCalledWith({
      where: { orcamentoId: 'orc-1', status: { in: ['PENDENTE', 'PAGO'] } },
    });
    client.pagamento.findFirst.mockResolvedValueOnce(null);
    expect(await repo.buscarVigentePorOrcamentoId('orc-2')).toBeNull();
  });

  it('buscarPorOsId lista do mais recente ao mais antigo', async () => {
    const { repo, client } = setup();
    client.pagamento.findMany.mockResolvedValueOnce([row(), row()]);
    expect(await repo.buscarPorOsId('os-1')).toHaveLength(2);
    expect(client.pagamento.findMany).toHaveBeenCalledWith({
      where: { osId: 'os-1' },
      orderBy: { criadoEm: 'desc' },
    });
  });
});
