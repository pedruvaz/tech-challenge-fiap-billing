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

describe('InMemoryUnitOfWork', () => {
  it('executa a função e devolve o resultado', async () => {
    await expect(
      new InMemoryUnitOfWork().run(() => Promise.resolve(7)),
    ).resolves.toBe(7);
  });
});
