import { RESPOSTAS } from '../../../contracts/mensagens';
import {
  OrcamentoAtivoExistenteError,
  OrcamentoInvalidoError,
  OrcamentoNaoEncontradoError,
  TokenExpiradoError,
  TokenInvalidoError,
  TransicaoInvalidaError,
} from '../../domain/orcamento.errors';
import {
  BASE_URL,
  criarAmbiente,
  itens,
  novoOrcamento,
  respostas,
  saga,
} from '../../testing/helpers';
import { AprovarOrcamentoUseCase } from './aprovar-orcamento.use-case';
import { CancelarOrcamentoUseCase } from './cancelar-orcamento.use-case';
import { ConsultarOrcamentoUseCase } from './consultar-orcamento.use-case';
import { RecusarOrcamentoUseCase } from './recusar-orcamento.use-case';

const comando = {
  osId: 'os-1',
  cliente: { nome: 'Maria', email: 'maria@example.com' },
  itens,
  ...saga,
};

function setup() {
  const env = criarAmbiente();
  return {
    ...env,
    aprovar: new AprovarOrcamentoUseCase(env.repo, env.outbox, env.uow),
    recusar: new RecusarOrcamentoUseCase(env.repo, env.outbox, env.uow),
    cancelar: new CancelarOrcamentoUseCase(env.repo, env.outbox, env.uow),
    consultar: new ConsultarOrcamentoUseCase(env.repo),
  };
}

describe('GerarOrcamentoUseCase', () => {
  it('persiste, responde orcamento-gerado e envia o e-mail com os links', async () => {
    const { gerar, repo, outbox, notificador } = setup();
    const { orcamento, criado } = await gerar.executar(comando);

    expect(criado).toBe(true);
    expect(await repo.buscarPorId(orcamento.id)).not.toBeNull();
    const [resposta] = await respostas(outbox);
    expect(resposta).toMatchObject({
      type: RESPOSTAS.orcamentoGerado,
      sagaId: 'saga-1',
      correlationId: 'corr-1',
      payload: {
        orcamentoId: orcamento.id,
        osId: 'os-1',
        valorTotalCentavos: 20000,
      },
    });
    expect(notificador.enviados).toHaveLength(1);
    const { linkAprovar, linkRecusar } = notificador.enviados[0];
    expect(linkAprovar).toBe(
      `${BASE_URL}/aprovacao/confirmar?token=${orcamento.tokenAprovacao}&acao=aprovar`,
    );
    expect(linkRecusar).toContain('acao=recusar');
  });

  it('é idempotente por OS: devolve o existente e responde de novo', async () => {
    const { gerar, outbox } = setup();
    const primeiro = await gerar.executar(comando);
    const segundo = await gerar.executar({ ...comando, sagaId: 'outra' });

    expect(segundo.criado).toBe(false);
    expect(segundo.orcamento.id).toBe(primeiro.orcamento.id);
    const envs = await respostas(outbox);
    expect(envs).toHaveLength(2);
    expect(envs[1].sagaId).toBe('outra');
  });

  it('repetido sobre orçamento ainda pendente reenvia o e-mail com o mesmo token', async () => {
    const { gerar, notificador } = setup();
    const primeiro = await gerar.executar(comando);
    const segundo = await gerar.executar(comando);

    expect(notificador.enviados).toHaveLength(2);
    expect(notificador.enviados[1].linkAprovar).toBe(
      notificador.enviados[0].linkAprovar,
    );
    expect(segundo.orcamento.tokenAprovacao).toBe(
      primeiro.orcamento.tokenAprovacao,
    );
  });

  it('falha no reenvio não desfaz nem lança', async () => {
    const { gerar, notificador, outbox } = setup();
    await gerar.executar(comando);
    notificador.falhar = true;
    await expect(gerar.executar(comando)).resolves.toMatchObject({
      criado: false,
    });
    expect(await respostas(outbox)).toHaveLength(2);
  });

  it('repetido com token expirado gera token novo (renova o prazo) antes de reenviar', async () => {
    const { gerar, repo, notificador } = setup();
    const { orcamento } = await gerar.executar(comando);
    const antigo = orcamento.tokenAprovacao;
    // força o vencimento do token no armazenamento
    const velho = (await repo.buscarPorId(orcamento.id))!;
    jest.useFakeTimers({ now: Date.now() + 8 * 24 * 3600 * 1000 });
    try {
      const segundo = await gerar.executar(comando);
      expect(segundo.criado).toBe(false);
      expect(segundo.orcamento.tokenAprovacao).not.toBe(antigo);
      expect(segundo.orcamento.tokenExpirado()).toBe(false);
      const gravado = await repo.buscarPorId(orcamento.id);
      expect(gravado?.tokenAprovacao).toBe(segundo.orcamento.tokenAprovacao);
      expect(await repo.buscarPorToken(antigo)).toBeNull();
      expect(velho.tokenExpirado()).toBe(true);
    } finally {
      jest.useRealTimers();
    }
    expect(notificador.enviados).toHaveLength(2);
    expect(notificador.enviados[1].linkAprovar).toContain(
      encodeURIComponent(
        (await repo.buscarPorId(orcamento.id))!.tokenAprovacao,
      ),
    );
  });

  it('repetido sobre orçamento já aprovado não reenvia e-mail', async () => {
    const { gerar, aprovar, notificador } = setup();
    const { orcamento } = await gerar.executar(comando);
    await aprovar.executar({ token: orcamento.tokenAprovacao });
    const segundo = await gerar.executar(comando);
    expect(segundo.orcamento.status).toBe('APROVADO');
    expect(notificador.enviados).toHaveLength(1);
  });

  it('corrida de dois gerar na mesma OS: o perdedor (violação do índice único) relê o ativo e devolve criado=false', async () => {
    const { gerar, repo, outbox } = setup();
    const vencedor = novoOrcamento({ osId: 'os-1' });
    // O outro processo já gravou, mas a leitura deste (stale) não viu.
    await repo.salvar(vencedor);
    jest.spyOn(repo, 'buscarAtivoPorOsId').mockResolvedValueOnce(null);
    jest
      .spyOn(repo, 'salvar')
      .mockRejectedValueOnce(new OrcamentoAtivoExistenteError('os-1'));

    const r = await gerar.executar(comando);
    expect(r.criado).toBe(false);
    expect(r.orcamento.id).toBe(vencedor.id);
    expect(await repo.listar({ osId: 'os-1' })).toHaveLength(1);
    expect(await respostas(outbox)).toHaveLength(1);
  });

  it('se o conflito persistir na segunda tentativa, propaga o erro de domínio', async () => {
    const { gerar, repo } = setup();
    jest
      .spyOn(repo, 'salvar')
      .mockRejectedValue(new OrcamentoAtivoExistenteError('os-1'));
    await expect(gerar.executar(comando)).rejects.toThrow(
      OrcamentoAtivoExistenteError,
    );
  });

  it('gera outro orçamento quando o anterior foi recusado', async () => {
    const { gerar, recusar } = setup();
    const a = await gerar.executar(comando);
    await recusar.executar({ token: a.orcamento.tokenAprovacao });
    const b = await gerar.executar(comando);
    expect(b.criado).toBe(true);
    expect(b.orcamento.id).not.toBe(a.orcamento.id);
  });

  it('falha no e-mail não desfaz o orçamento', async () => {
    const { gerar, repo, notificador } = setup();
    notificador.falhar = true;
    const { orcamento } = await gerar.executar(comando);
    expect(await repo.buscarPorId(orcamento.id)).not.toBeNull();
  });

  it('propaga erro de domínio sem gravar nada', async () => {
    const { gerar, repo, outbox } = setup();
    await expect(gerar.executar({ ...comando, itens: [] })).rejects.toThrow(
      OrcamentoInvalidoError,
    );
    expect(await repo.listar({})).toHaveLength(0);
    expect(await respostas(outbox)).toHaveLength(0);
  });
});

describe('Aprovar e Recusar', () => {
  it('aprova pelo token e responde orcamento-aprovado com a saga do orçamento', async () => {
    const { gerar, aprovar, outbox, repo } = setup();
    const { orcamento } = await gerar.executar(comando);
    await aprovar.executar({ token: orcamento.tokenAprovacao });

    expect((await repo.buscarPorId(orcamento.id))?.status).toBe('APROVADO');
    const envs = await respostas(outbox);
    expect(envs[1]).toMatchObject({
      type: RESPOSTAS.orcamentoAprovado,
      sagaId: 'saga-1',
      payload: {
        orcamentoId: orcamento.id,
        osId: 'os-1',
        valorTotalCentavos: 20000,
      },
    });
  });

  it('recusa com motivo e responde orcamento-recusado', async () => {
    const { gerar, recusar, outbox } = setup();
    const { orcamento } = await gerar.executar(comando);
    await recusar.executar({ token: orcamento.tokenAprovacao, motivo: 'caro' });
    const envs = await respostas(outbox);
    expect(envs[1]).toMatchObject({
      type: RESPOSTAS.orcamentoRecusado,
      payload: { orcamentoId: orcamento.id, osId: 'os-1', motivo: 'caro' },
    });
  });

  it('segunda resposta com o mesmo token dá transição inválida (409)', async () => {
    const { gerar, aprovar, recusar } = setup();
    const { orcamento } = await gerar.executar(comando);
    await aprovar.executar({ token: orcamento.tokenAprovacao });
    await expect(
      aprovar.executar({ token: orcamento.tokenAprovacao }),
    ).rejects.toThrow(TransicaoInvalidaError);
    await expect(
      recusar.executar({ token: orcamento.tokenAprovacao }),
    ).rejects.toThrow(TransicaoInvalidaError);
  });

  it('corrida aprovar x recusar a partir do mesmo estado lido: só uma vence e só ela publica', async () => {
    const { gerar, aprovar, recusar, repo, outbox } = setup();
    const { orcamento } = await gerar.executar(comando);
    const token = orcamento.tokenAprovacao;
    // as duas requisições leram o orçamento ainda pendente
    const leitura = await repo.buscarPorToken(token);
    jest.spyOn(repo, 'buscarPorToken').mockResolvedValue(leitura);

    await aprovar.executar({ token });
    await expect(recusar.executar({ token, motivo: 'caro' })).rejects.toThrow(
      TransicaoInvalidaError,
    );

    expect((await repo.buscarPorId(orcamento.id))?.status).toBe('APROVADO');
    const tipos = (await respostas(outbox)).map((e) => e.type);
    expect(tipos).toEqual([
      RESPOSTAS.orcamentoGerado,
      RESPOSTAS.orcamentoAprovado,
    ]);
  });

  it('token desconhecido -> inválido; expirado -> expirado', async () => {
    const { gerar, aprovar } = setup();
    const { orcamento } = await gerar.executar(comando);
    await expect(aprovar.executar({ token: 'nope' })).rejects.toThrow(
      TokenInvalidoError,
    );
    const depois = new Date(orcamento.tokenExpiraEm.getTime() + 1000);
    await expect(
      aprovar.executar({ token: orcamento.tokenAprovacao, agora: depois }),
    ).rejects.toThrow(TokenExpiradoError);
  });
});

describe('CancelarOrcamentoUseCase', () => {
  it('cancela pendente e responde orcamento-cancelado', async () => {
    const { gerar, cancelar, repo, outbox } = setup();
    const { orcamento } = await gerar.executar(comando);
    await cancelar.executar({ osId: 'os-1', ...saga });
    expect((await repo.buscarPorId(orcamento.id))?.status).toBe('CANCELADO');
    const envs = await respostas(outbox);
    expect(envs[1]).toMatchObject({
      type: RESPOSTAS.orcamentoCancelado,
      payload: { orcamentoId: orcamento.id, osId: 'os-1' },
    });
  });

  it('cancela aprovado', async () => {
    const { gerar, aprovar, cancelar, repo } = setup();
    const { orcamento } = await gerar.executar(comando);
    await aprovar.executar({ token: orcamento.tokenAprovacao });
    await cancelar.executar({ osId: 'os-1', ...saga });
    expect((await repo.buscarPorId(orcamento.id))?.status).toBe('CANCELADO');
  });

  it('é idempotente: repetir responde de novo com o mesmo orçamento', async () => {
    const { gerar, cancelar, outbox } = setup();
    const { orcamento } = await gerar.executar(comando);
    await cancelar.executar({ osId: 'os-1', ...saga });
    await cancelar.executar({ osId: 'os-1', ...saga });
    const envs = await respostas(outbox);
    expect(
      envs.filter((e) => e.type === RESPOSTAS.orcamentoCancelado),
    ).toHaveLength(2);
    expect((envs[2].payload as { orcamentoId: string }).orcamentoId).toBe(
      orcamento.id,
    );
  });

  it('OS sem orçamento: responde cancelado com orcamentoId null', async () => {
    const { cancelar, outbox } = setup();
    await cancelar.executar({ osId: 'os-x', ...saga });
    const [env] = await respostas(outbox);
    expect(env.payload).toEqual({ orcamentoId: null, osId: 'os-x' });
  });

  it('orçamento recusado: já satisfeito, responde cancelado sem mudar o estado', async () => {
    const { gerar, recusar, cancelar, repo, outbox } = setup();
    const { orcamento } = await gerar.executar(comando);
    await recusar.executar({ token: orcamento.tokenAprovacao, motivo: 'caro' });
    await cancelar.executar({ osId: 'os-1', ...saga });

    const final = await repo.buscarPorId(orcamento.id);
    expect(final?.status).toBe('RECUSADO');
    expect(final?.motivoRecusa).toBe('caro');
    const ultima = (await respostas(outbox)).at(-1);
    expect(ultima).toMatchObject({
      type: RESPOSTAS.orcamentoCancelado,
      payload: { orcamentoId: orcamento.id, osId: 'os-1' },
    });
  });

  it('corrida: CAS falha na 1ª tentativa, relê e cancela o aprovado na 2ª', async () => {
    const { gerar, aprovar, cancelar, repo, outbox } = setup();
    const { orcamento } = await gerar.executar(comando);
    const leitura = await repo.listar({ osId: 'os-1' });
    const listar = jest.spyOn(repo, 'listar').mockResolvedValueOnce(leitura);

    await aprovar.executar({ token: orcamento.tokenAprovacao });
    await cancelar.executar({ osId: 'os-1', ...saga });

    expect(listar).toHaveBeenCalledTimes(2);
    expect((await repo.buscarPorId(orcamento.id))?.status).toBe('CANCELADO');
    expect(
      (await respostas(outbox)).filter(
        (e) => e.type === RESPOSTAS.orcamentoCancelado,
      ),
    ).toHaveLength(1);
  });

  it('corrida persistente: desiste após 2 tentativas (transição inválida)', async () => {
    const { gerar, aprovar, cancelar, repo, outbox } = setup();
    const { orcamento } = await gerar.executar(comando);
    // uma leitura velha (PENDENTE) por tentativa, cada uma com sua cópia
    const leituras = [
      await repo.listar({ osId: 'os-1' }),
      await repo.listar({ osId: 'os-1' }),
    ];
    jest
      .spyOn(repo, 'listar')
      .mockResolvedValueOnce(leituras[0])
      .mockResolvedValueOnce(leituras[1]);

    await aprovar.executar({ token: orcamento.tokenAprovacao });
    // o cancelar leu PENDENTE e tenta CANCELADO a partir dele
    await expect(cancelar.executar({ osId: 'os-1', ...saga })).rejects.toThrow(
      TransicaoInvalidaError,
    );
    expect(repo.listar).toHaveBeenCalledTimes(2);
    expect((await repo.buscarPorId(orcamento.id))?.status).toBe('APROVADO');
    expect(
      (await respostas(outbox)).some(
        (e) => e.type === RESPOSTAS.orcamentoCancelado,
      ),
    ).toBe(false);
  });
});

describe('ConsultarOrcamentoUseCase', () => {
  it('busca por id, lista por OS e valida token', async () => {
    const { gerar, consultar } = setup();
    const { orcamento } = await gerar.executar(comando);
    await gerar.executar({ ...comando, osId: 'os-2' });

    expect((await consultar.porId(orcamento.id)).osId).toBe('os-1');
    expect(await consultar.listar()).toHaveLength(2);
    expect(await consultar.listar({ osId: 'os-2' })).toHaveLength(1);
    expect((await consultar.porToken(orcamento.tokenAprovacao)).id).toBe(
      orcamento.id,
    );
    await expect(consultar.porId('nada')).rejects.toThrow(
      OrcamentoNaoEncontradoError,
    );
    await expect(consultar.porToken('nada')).rejects.toThrow(
      TokenInvalidoError,
    );
  });
});
