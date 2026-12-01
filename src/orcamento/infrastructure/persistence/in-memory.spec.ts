import { OrcamentoAtivoExistenteError } from '../../domain/orcamento.errors';
import { novoOrcamento } from '../../testing/helpers';
import { InMemoryOrcamentoRepository } from './in-memory-orcamento.repository';
import { InMemoryUnitOfWork } from './in-memory-unit-of-work';

describe('InMemoryOrcamentoRepository', () => {
  it('guarda cópias e consulta por id, token, OS ativa e listagem', async () => {
    const repo = new InMemoryOrcamentoRepository();
    const a = novoOrcamento({ osId: 'os-1' });
    const b = novoOrcamento({ osId: 'os-2' });
    await repo.salvar(a);
    await repo.salvar(b);

    a.aprovar(); // mutação local não vaza sem salvar
    expect((await repo.buscarPorId(a.id))?.status).toBe('PENDENTE_APROVACAO');
    expect(await repo.buscarPorId('x')).toBeNull();
    expect((await repo.buscarPorToken(b.tokenAprovacao))?.id).toBe(b.id);
    expect(await repo.buscarPorToken('x')).toBeNull();
    expect((await repo.buscarAtivoPorOsId('os-1'))?.id).toBe(a.id);
    expect(await repo.buscarAtivoPorOsId('os-9')).toBeNull();
    expect(await repo.listar({})).toHaveLength(2);
    expect(await repo.listar({ osId: 'os-2' })).toHaveLength(1);

    const c = novoOrcamento({ osId: 'os-1' });
    c.cancelar();
    await repo.salvar(c);
    expect((await repo.buscarAtivoPorOsId('os-1'))?.id).toBe(a.id);
  });
});

describe('InMemoryOrcamentoRepository (concorrência)', () => {
  it('atualizar é compare-and-set: de duas transições a partir do mesmo estado lido, só uma vence', async () => {
    const repo = new InMemoryOrcamentoRepository();
    const o = novoOrcamento();
    await repo.salvar(o);

    const leituraA = (await repo.buscarPorId(o.id))!;
    const leituraB = (await repo.buscarPorId(o.id))!;
    leituraA.aprovar();
    leituraB.recusar('caro');

    await expect(repo.atualizar(leituraA, 'PENDENTE_APROVACAO')).resolves.toBe(
      true,
    );
    await expect(repo.atualizar(leituraB, 'PENDENTE_APROVACAO')).resolves.toBe(
      false,
    );
    const final = await repo.buscarPorId(o.id);
    expect(final?.status).toBe('APROVADO');
    expect(final?.motivoRecusa).toBeUndefined();
  });

  it('atualizar de orçamento inexistente devolve false', async () => {
    const repo = new InMemoryOrcamentoRepository();
    await expect(
      repo.atualizar(novoOrcamento(), 'PENDENTE_APROVACAO'),
    ).resolves.toBe(false);
  });

  it('salvar rejeita um segundo orçamento ativo na mesma OS, mas aceita inativos', async () => {
    const repo = new InMemoryOrcamentoRepository();
    const a = novoOrcamento({ osId: 'os-1' });
    await repo.salvar(a);
    await expect(repo.salvar(novoOrcamento({ osId: 'os-1' }))).rejects.toThrow(
      OrcamentoAtivoExistenteError,
    );

    const cancelado = novoOrcamento({ osId: 'os-1' });
    cancelado.cancelar();
    await expect(repo.salvar(cancelado)).resolves.toBeUndefined();
    // regravar o próprio ativo não conflita consigo mesmo
    await expect(repo.salvar(a)).resolves.toBeUndefined();
  });
});

describe('InMemoryUnitOfWork', () => {
  it('executa a função e devolve o resultado', async () => {
    await expect(
      new InMemoryUnitOfWork().run(() => Promise.resolve(7)),
    ).resolves.toBe(7);
  });
});
