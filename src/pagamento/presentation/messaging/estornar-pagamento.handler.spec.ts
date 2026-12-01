import { COMANDOS, RESPOSTAS } from '../../../contracts/mensagens';
import { comando } from '../../../orcamento/testing/helpers';
import { GatewayDePagamentoError } from '../../application/ports/gateway-de-pagamento';
import { PagamentoError } from '../../domain/pagamento.errors';
import {
  criarAmbientePagamento,
  pagamentoPago,
  respostas,
} from '../../testing/helpers';
import { EstornarPagamentoHandler } from './estornar-pagamento.handler';

function setup() {
  const env = criarAmbientePagamento();
  return {
    ...env,
    handler: new EstornarPagamentoHandler(env.estornar, env.outbox),
  };
}

describe('EstornarPagamentoHandler', () => {
  it('tem o tipo do comando', () => {
    expect(setup().handler.type).toBe(COMANDOS.estornarPagamento);
  });

  it('comando válido estorna e responde pagamento-estornado', async () => {
    const env = setup();
    const { orcamento } = await pagamentoPago(env);
    await env.handler.handle(
      comando(COMANDOS.estornarPagamento, {
        osId: orcamento.osId,
        motivo: 'saga abortada',
      }),
    );
    const [resposta] = await respostas(env.outbox);
    expect(resposta.type).toBe(RESPOSTAS.pagamentoEstornado);
  });

  it.each([
    ['sem osId', {}, null],
    ['payload nulo', null, null],
    ['motivo com tipo errado', { osId: 'os-1', motivo: 5 }, 'os-1'],
  ])(
    'payload inválido (%s) responde estorno-falhou e não lança',
    async (_n, payload, osId) => {
      const { handler, outbox } = setup();
      await handler.handle(comando(COMANDOS.estornarPagamento, payload));
      const [env] = await respostas(outbox);
      expect(env.type).toBe(RESPOSTAS.estornoFalhou);
      expect(env.payload).toMatchObject({ osId });
    },
  );

  it('erro de domínio vira estorno-falhou', async () => {
    const { handler, estornar, outbox } = setup();
    jest
      .spyOn(estornar, 'executar')
      .mockRejectedValue(new PagamentoError('TRANSICAO_INVALIDA', 'não pode'));
    await handler.handle(comando(COMANDOS.estornarPagamento, { osId: 'os-1' }));
    const [env] = await respostas(outbox);
    expect(env.type).toBe(RESPOSTAS.estornoFalhou);
    expect(env.payload).toEqual({ osId: 'os-1', motivo: 'não pode' });
  });

  it('erro do MP propaga (a mensagem vai para a DLQ)', async () => {
    const env = setup();
    const { orcamento } = await pagamentoPago(env);
    env.gateway.programarFalhaDeEstorno(
      new GatewayDePagamentoError('MP 503', 503, true),
    );
    await expect(
      env.handler.handle(
        comando(COMANDOS.estornarPagamento, { osId: orcamento.osId }),
      ),
    ).rejects.toBeInstanceOf(GatewayDePagamentoError);
    expect(await respostas(env.outbox)).toHaveLength(0);
  });
});
