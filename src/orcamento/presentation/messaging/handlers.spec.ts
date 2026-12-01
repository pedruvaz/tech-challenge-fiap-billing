import { COMANDOS, RESPOSTAS } from '../../../contracts/mensagens';
import { CancelarOrcamentoUseCase } from '../../application/use-cases/cancelar-orcamento.use-case';
import { AprovarOrcamentoUseCase } from '../../application/use-cases/aprovar-orcamento.use-case';
import {
  criarAmbiente,
  comando,
  itens,
  respostas,
} from '../../testing/helpers';
import { CancelarOrcamentoHandler } from './cancelar-orcamento.handler';
import { GerarOrcamentoHandler } from './gerar-orcamento.handler';
import { osIdDe, validarPayload, GerarOrcamentoDto } from './comandos.dto';

const payloadValido = {
  osId: 'os-1',
  cliente: { nome: 'Maria', email: 'maria@example.com' },
  itens,
};

function setup() {
  const env = criarAmbiente();
  const cancelar = new CancelarOrcamentoUseCase(env.repo, env.outbox, env.uow);
  return {
    ...env,
    aprovar: new AprovarOrcamentoUseCase(env.repo, env.outbox, env.uow),
    gerarHandler: new GerarOrcamentoHandler(env.gerar, env.outbox),
    cancelarHandler: new CancelarOrcamentoHandler(cancelar, env.outbox),
  };
}

describe('GerarOrcamentoHandler', () => {
  it('tem o tipo do comando', () => {
    expect(setup().gerarHandler.type).toBe(COMANDOS.gerarOrcamento);
  });

  it('comando válido gera o orçamento e responde orcamento-gerado', async () => {
    const { gerarHandler, outbox, repo } = setup();
    await gerarHandler.handle(comando(COMANDOS.gerarOrcamento, payloadValido));
    expect(await repo.listar({})).toHaveLength(1);
    const [env] = await respostas(outbox);
    expect(env.type).toBe(RESPOSTAS.orcamentoGerado);
  });

  it.each([
    ['sem itens', { ...payloadValido, itens: [] }, 'os-1'],
    [
      'e-mail inválido',
      { ...payloadValido, cliente: { nome: 'M', email: 'x' } },
      'os-1',
    ],
    [
      'item com preço fracionado',
      {
        ...payloadValido,
        itens: [{ ...itens[0], precoUnitarioCentavos: 1.5 }],
      },
      'os-1',
    ],
    ['sem osId', { cliente: payloadValido.cliente, itens }, null],
    ['payload nulo', null, null],
  ])(
    'payload inválido (%s) responde orcamento-falhou e não lança',
    async (_n, payload, osId) => {
      const { gerarHandler, outbox, repo } = setup();
      await expect(
        gerarHandler.handle(comando(COMANDOS.gerarOrcamento, payload)),
      ).resolves.toBeUndefined();
      expect(await repo.listar({})).toHaveLength(0);
      const [env] = await respostas(outbox);
      expect(env.type).toBe(RESPOSTAS.orcamentoFalhou);
      expect(env.payload).toMatchObject({ osId });
      expect((env.payload as { motivo: string }).motivo).toMatch(
        /inválido|ausente/,
      );
    },
  );

  it.each([
    ['quantidade acima de int32', { quantidade: 2_147_483_648 }],
    ['preço acima de int32', { precoUnitarioCentavos: 2_147_483_648 }],
    ['descrição longa demais', { descricao: 'x'.repeat(501) }],
    ['referenciaId longo demais', { referenciaId: 'x'.repeat(101) }],
  ])('item com %s responde orcamento-falhou (nunca DLQ)', async (_n, over) => {
    const { gerarHandler, outbox, repo } = setup();
    await expect(
      gerarHandler.handle(
        comando(COMANDOS.gerarOrcamento, {
          ...payloadValido,
          itens: [{ ...itens[0], ...over }],
        }),
      ),
    ).resolves.toBeUndefined();
    expect(await repo.listar({})).toHaveLength(0);
    const [env] = await respostas(outbox);
    expect(env.type).toBe(RESPOSTAS.orcamentoFalhou);
  });

  it.each([
    [
      'nome longo demais',
      { cliente: { nome: 'x'.repeat(201), email: 'm@e.com' } },
    ],
    [
      'e-mail longo demais',
      { cliente: { nome: 'M', email: `${'a'.repeat(320)}@example.com` } },
    ],
    ['osId longo demais', { osId: 'x'.repeat(101) }],
  ])('%s responde orcamento-falhou', async (_n, over) => {
    const { gerarHandler, outbox } = setup();
    await gerarHandler.handle(
      comando(COMANDOS.gerarOrcamento, { ...payloadValido, ...over }),
    );
    expect((await respostas(outbox))[0].type).toBe(RESPOSTAS.orcamentoFalhou);
  });

  it('quantidade x preço do item acima do limite (ambos válidos isolados) responde orcamento-falhou', async () => {
    const { gerarHandler, outbox } = setup();
    await gerarHandler.handle(
      comando(COMANDOS.gerarOrcamento, {
        ...payloadValido,
        itens: [
          { ...itens[0], quantidade: 50_000, precoUnitarioCentavos: 50_000 },
        ],
      }),
    );
    expect((await respostas(outbox))[0].type).toBe(RESPOSTAS.orcamentoFalhou);
  });

  it('erro de domínio vira orcamento-falhou; outros erros propagam', async () => {
    const { gerarHandler, gerar, outbox } = setup();
    const grande = {
      ...payloadValido,
      itens: [
        { ...itens[0], quantidade: 3, precoUnitarioCentavos: 2_000_000_000 },
      ],
    };
    await gerarHandler.handle(comando(COMANDOS.gerarOrcamento, grande));
    expect((await respostas(outbox))[0].type).toBe(RESPOSTAS.orcamentoFalhou);

    jest.spyOn(gerar, 'executar').mockRejectedValue(new Error('banco caiu'));
    await expect(
      gerarHandler.handle(comando(COMANDOS.gerarOrcamento, payloadValido)),
    ).rejects.toThrow('banco caiu');
  });
});

describe('CancelarOrcamentoHandler', () => {
  it('cancela e responde orcamento-cancelado', async () => {
    const { gerarHandler, cancelarHandler, outbox } = setup();
    await gerarHandler.handle(comando(COMANDOS.gerarOrcamento, payloadValido));
    await cancelarHandler.handle(
      comando(COMANDOS.cancelarOrcamento, {
        osId: 'os-1',
        motivo: 'cliente desistiu',
      }),
    );
    const envs = await respostas(outbox);
    expect(envs[1].type).toBe(RESPOSTAS.orcamentoCancelado);
  });

  it('payload inválido responde falha', async () => {
    const { cancelarHandler, outbox } = setup();
    await cancelarHandler.handle(
      comando(COMANDOS.cancelarOrcamento, { motivo: 1 }),
    );
    const [env] = await respostas(outbox);
    expect(env.type).toBe(RESPOSTAS.orcamentoFalhou);
    expect(env.payload).toMatchObject({ osId: null });
  });

  it('orçamento recusado: responde cancelado (já satisfeito); erro genérico propaga', async () => {
    const { gerarHandler, cancelarHandler, repo, outbox } = setup();
    await gerarHandler.handle(comando(COMANDOS.gerarOrcamento, payloadValido));
    const [o] = await repo.listar({});
    const recusado = await repo.buscarPorId(o.id);
    recusado!.recusar(undefined);
    await repo.salvar(recusado!);
    await cancelarHandler.handle(
      comando(COMANDOS.cancelarOrcamento, { osId: 'os-1' }),
    );
    expect((await respostas(outbox)).at(-1)?.type).toBe(
      RESPOSTAS.orcamentoCancelado,
    );
    expect((await repo.buscarPorId(o.id))?.status).toBe('RECUSADO');

    jest.spyOn(repo, 'listar').mockRejectedValue(new Error('banco caiu'));
    await expect(
      cancelarHandler.handle(
        comando(COMANDOS.cancelarOrcamento, { osId: 'os-1' }),
      ),
    ).rejects.toThrow('banco caiu');
  });
});

describe('validarPayload / osIdDe', () => {
  it('valida e descarta campos extras', () => {
    const r = validarPayload(GerarOrcamentoDto, { ...payloadValido, extra: 1 });
    expect(r.ok).toBe(true);
    expect(osIdDe({ osId: '' })).toBeNull();
    expect(osIdDe(undefined)).toBeNull();
    expect(osIdDe({ osId: 'x' })).toBe('x');
  });
});
