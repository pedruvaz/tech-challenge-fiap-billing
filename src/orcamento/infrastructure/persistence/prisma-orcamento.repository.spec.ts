import type { PrismaService } from '../../../prisma/prisma.service';
import { OrcamentoAtivoExistenteError } from '../../domain/orcamento.errors';
import { novoOrcamento } from '../../testing/helpers';
import { PrismaOrcamentoRepository } from './prisma-orcamento.repository';
import { PrismaUnitOfWork } from './prisma-unit-of-work';

function setup() {
  const client = {
    orcamento: {
      upsert: jest.fn().mockResolvedValue(undefined),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
  };
  const prisma = {
    client,
    executarEmTransacao: jest.fn((fn: () => Promise<unknown>) => fn()),
  } as unknown as PrismaService;
  return { client, prisma, repo: new PrismaOrcamentoRepository(prisma) };
}

function row(o = novoOrcamento()) {
  return {
    id: o.id,
    osId: o.osId,
    clienteNome: o.clienteNome,
    clienteEmail: o.clienteEmail,
    status: o.status,
    valorTotalCentavos: o.valorTotalCentavos,
    motivoRecusa: null,
    tokenAprovacao: o.tokenAprovacao,
    tokenExpiraEm: o.tokenExpiraEm,
    sagaId: o.sagaId,
    correlationId: o.correlationId,
    criadoEm: o.criadoEm,
    atualizadoEm: o.atualizadoEm,
    itens: o.itens.map((i, posicao) => ({
      id: `i${posicao}`,
      orcamentoId: o.id,
      posicao,
      ...i,
    })),
  };
}

describe('PrismaOrcamentoRepository', () => {
  it('salvar faz upsert com itens só na criação e status/motivo na atualização', async () => {
    const { repo, client } = setup();
    const o = novoOrcamento();
    o.recusar('caro');
    await repo.salvar(o);

    const arg = client.orcamento.upsert.mock.calls[0][0];
    expect(arg.where).toEqual({ id: o.id });
    expect(arg.create.itens.create).toHaveLength(2);
    expect(arg.create.itens.create[1]).toMatchObject({
      posicao: 1,
      tipo: 'PECA',
      quantidade: 2,
    });
    expect(arg.create.valorTotalCentavos).toBe(20000);
    expect(arg.update).toEqual({ status: 'RECUSADO', motivoRecusa: 'caro' });
  });

  it('salvar traduz P2002 (índice único parcial) em OrcamentoAtivoExistenteError', async () => {
    const { repo, client } = setup();
    client.orcamento.upsert.mockRejectedValueOnce(
      Object.assign(new Error('unique'), { code: 'P2002' }),
    );
    await expect(repo.salvar(novoOrcamento())).rejects.toThrow(
      OrcamentoAtivoExistenteError,
    );
    const outro = new Error('banco caiu');
    client.orcamento.upsert.mockRejectedValueOnce(outro);
    await expect(repo.salvar(novoOrcamento())).rejects.toBe(outro);
  });

  it('atualizar é condicional ao status esperado (updateMany) e informa se atualizou', async () => {
    const { repo, client } = setup();
    const o = novoOrcamento();
    o.recusar('caro');

    await expect(repo.atualizar(o, 'PENDENTE_APROVACAO')).resolves.toBe(true);
    const arg = client.orcamento.updateMany.mock.calls[0][0];
    expect(arg.where).toEqual({ id: o.id, status: 'PENDENTE_APROVACAO' });
    expect(arg.data).toMatchObject({
      status: 'RECUSADO',
      motivoRecusa: 'caro',
      tokenAprovacao: o.tokenAprovacao,
    });

    client.orcamento.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(repo.atualizar(o, 'PENDENTE_APROVACAO')).resolves.toBe(false);
  });

  it('salvar grava motivo nulo quando não há', async () => {
    const { repo, client } = setup();
    await repo.salvar(novoOrcamento());
    expect(
      client.orcamento.upsert.mock.calls[0][0].update.motivoRecusa,
    ).toBeNull();
  });

  it('buscas mapeiam a linha para a entidade (ou null)', async () => {
    const { repo, client } = setup();
    const r = row();
    client.orcamento.findUnique
      .mockResolvedValueOnce(r)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(r);
    client.orcamento.findFirst
      .mockResolvedValueOnce(r)
      .mockResolvedValueOnce(null);

    expect((await repo.buscarPorId(r.id))?.itens).toHaveLength(2);
    expect(await repo.buscarPorId('x')).toBeNull();
    expect((await repo.buscarPorToken(r.tokenAprovacao))?.id).toBe(r.id);
    expect((await repo.buscarAtivoPorOsId('os-1'))?.osId).toBe('os-1');
    expect(client.orcamento.findFirst.mock.calls[0][0].where).toEqual({
      osId: 'os-1',
      status: { in: ['PENDENTE_APROVACAO', 'APROVADO'] },
    });
    expect(await repo.buscarAtivoPorOsId('os-1')).toBeNull();
  });

  it('listar filtra por OS quando informada', async () => {
    const { repo, client } = setup();
    client.orcamento.findMany.mockResolvedValue([
      { ...row(), motivoRecusa: 'x' },
    ]);
    const lista = await repo.listar({ osId: 'os-1' });
    expect(lista[0].motivoRecusa).toBe('x');
    expect(client.orcamento.findMany.mock.calls[0][0].where).toEqual({
      osId: 'os-1',
    });
    await repo.listar({});
    expect(client.orcamento.findMany.mock.calls[1][0].where).toBeUndefined();
  });
});

describe('PrismaUnitOfWork', () => {
  it('delega para a transação do PrismaService', async () => {
    const { prisma } = setup();
    const uow = new PrismaUnitOfWork(prisma);
    await expect(uow.run(() => Promise.resolve('ok'))).resolves.toBe('ok');
    expect(prisma.executarEmTransacao).toHaveBeenCalledTimes(1);
  });
});
