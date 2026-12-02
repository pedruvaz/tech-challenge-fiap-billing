import { COMANDOS, RESPOSTAS } from '../../../contracts/mensagens';
import { comando } from '../../../orcamento/testing/helpers';
import { GatewayDePagamentoError } from '../../application/ports/gateway-de-pagamento';
import { criarAmbientePagamento, respostas } from '../../testing/helpers';
import { CobrarHandler } from './cobrar.handler';

async function setup() {
  const env = criarAmbientePagamento();
  const orcamento = await env.orcamentoAprovado();
  return {
    ...env,
    orcamento,
    handler: new CobrarHandler(env.cobrar, env.outbox),
  };
}

describe('CobrarHandler', () => {
  it('tem o tipo do comando', async () => {
    expect((await setup()).handler.type).toBe(COMANDOS.cobrar);
  });

  it('comando válido responde cobranca-criada', async () => {
    const { handler, outbox, orcamento } = await setup();
    await handler.handle(
      comando(COMANDOS.cobrar, {
        osId: orcamento.osId,
        orcamentoId: orcamento.id,
      }),
    );
    const [env] = await respostas(outbox);
    expect(env.type).toBe(RESPOSTAS.cobrancaCriada);
  });

  it.each([
    ['sem orcamentoId', { osId: 'os-1' }, 'os-1', null],
    ['payload nulo', null, null, null],
    ['tipos errados', { osId: 1, orcamentoId: 2 }, null, null],
  ])(
    'payload inválido (%s) responde cobranca-falhou e não lança',
    async (_n, payload, osId, orcamentoId) => {
      const { handler, outbox } = await setup();
      await handler.handle(comando(COMANDOS.cobrar, payload));
      const [env] = await respostas(outbox);
      expect(env.type).toBe(RESPOSTAS.cobrancaFalhou);
      expect(env.payload).toMatchObject({ osId, orcamentoId });
      expect((env.payload as { motivo: string }).motivo).toMatch(
        /inválido|ausente/,
      );
    },
  );

  it('orçamento não aprovado responde cobranca-falhou com o motivo', async () => {
    const { handler, outbox, repo, orcamento } = await setup();
    const salvo = (await repo.buscarPorId(orcamento.id))!;
    salvo.cancelar();
    await repo.salvar(salvo);
    await handler.handle(
      comando(COMANDOS.cobrar, {
        osId: orcamento.osId,
        orcamentoId: orcamento.id,
      }),
    );
    const [env] = await respostas(outbox);
    expect(env.type).toBe(RESPOSTAS.cobrancaFalhou);
    expect(env.payload).toMatchObject({
      osId: orcamento.osId,
      orcamentoId: orcamento.id,
    });
    expect((env.payload as { motivo: string }).motivo).toContain('APROVADO');
  });

  it('erro de infraestrutura (MP) propaga para a mensagem ir à DLQ', async () => {
    const { handler, gateway, outbox, orcamento } = await setup();
    jest
      .spyOn(gateway, 'criarCobranca')
      .mockRejectedValue(new GatewayDePagamentoError('fora', 503, true));
    await expect(
      handler.handle(
        comando(COMANDOS.cobrar, {
          osId: orcamento.osId,
          orcamentoId: orcamento.id,
        }),
      ),
    ).rejects.toBeInstanceOf(GatewayDePagamentoError);
    expect(await respostas(outbox)).toHaveLength(0);
  });
});
