import type { ArgumentsHost } from '@nestjs/common';
import { AprovarOrcamentoUseCase } from '../../application/use-cases/aprovar-orcamento.use-case';
import { ConsultarOrcamentoUseCase } from '../../application/use-cases/consultar-orcamento.use-case';
import { RecusarOrcamentoUseCase } from '../../application/use-cases/recusar-orcamento.use-case';
import {
  OrcamentoAtivoExistenteError,
  OrcamentoError,
  OrcamentoInvalidoError,
  OrcamentoNaoEncontradoError,
  TokenExpiradoError,
  TokenInvalidoError,
  TransicaoInvalidaError,
} from '../../domain/orcamento.errors';
import {
  criarAmbiente,
  novoOrcamento,
  itens,
  saga,
} from '../../testing/helpers';
import { AprovacaoController } from './aprovacao.controller';
import {
  paginaConfirmacao,
  paginaErro,
  paginaResultado,
} from './aprovacao.pages';
import { OrcamentoExceptionFilter } from './orcamento-exception.filter';
import { OrcamentoController } from './orcamento.controller';
import { OrcamentoResponseDto } from './orcamento.dto';

async function ambiente() {
  const env = criarAmbiente();
  const { orcamento } = await env.gerar.executar({
    osId: 'os-1',
    cliente: { nome: '<script>x</script>', email: 'm@example.com' },
    itens,
    ...saga,
  });
  const consultar = new ConsultarOrcamentoUseCase(env.repo);
  return {
    ...env,
    orcamento,
    consultar,
    aprovacao: new AprovacaoController(
      consultar,
      new AprovarOrcamentoUseCase(env.repo, env.outbox, env.uow),
      new RecusarOrcamentoUseCase(env.repo, env.outbox, env.uow),
    ),
    orcamentos: new OrcamentoController(consultar),
  };
}

describe('OrcamentoController', () => {
  it('lista e busca sem expor o token de aprovação', async () => {
    const { orcamentos, orcamento } = await ambiente();
    const lista = await orcamentos.listar({ osId: 'os-1' });
    expect(lista).toHaveLength(1);
    const um = await orcamentos.buscar({ id: orcamento.id });
    expect(um).toMatchObject({
      id: orcamento.id,
      valorTotalCentavos: 20000,
      status: 'PENDENTE_APROVACAO',
    });
    expect(JSON.stringify(um)).not.toContain(orcamento.tokenAprovacao);
    expect(
      Object.keys(OrcamentoResponseDto.from(novoOrcamento())),
    ).not.toContain('tokenAprovacao');
  });

  it('busca inexistente lança não encontrado', async () => {
    const { orcamentos } = await ambiente();
    await expect(orcamentos.buscar({ id: 'x' })).rejects.toThrow(
      OrcamentoNaoEncontradoError,
    );
  });
});

describe('AprovacaoController', () => {
  it('confirmar renderiza a página escapando o nome do cliente', async () => {
    const { aprovacao, orcamento } = await ambiente();
    const html = await aprovacao.confirmar({
      token: orcamento.tokenAprovacao,
      acao: 'aprovar',
    });
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>x');
    expect(html).toContain('/aprovacao/processar?token=');
  });

  it.each([
    ['aprovar', 'aprovado'],
    ['recusar', 'recusado'],
  ] as const)(
    'confirmar de orçamento já %s mostra a decisão tomada em vez do formulário',
    async (acao, decisao) => {
      const { aprovacao, orcamento } = await ambiente();
      await aprovacao.processar({ token: orcamento.tokenAprovacao, acao }, {});
      const html = await aprovacao.confirmar({
        token: orcamento.tokenAprovacao,
        acao: 'aprovar',
      });
      expect(html).toContain(`já foi ${decisao}`);
      expect(html).not.toContain('<form');
    },
  );

  it('confirmar de orçamento cancelado mostra que foi cancelado', async () => {
    const { aprovacao, orcamento, repo } = await ambiente();
    const o = (await repo.buscarPorId(orcamento.id))!;
    o.cancelar();
    await repo.atualizar(o, 'PENDENTE_APROVACAO');
    const html = await aprovacao.confirmar({
      token: orcamento.tokenAprovacao,
      acao: 'recusar',
    });
    expect(html).toContain('já foi cancelado');
    expect(html).not.toContain('<form');
  });

  it('confirmar com token expirado lança (a página de expirado é montada pelo filtro)', async () => {
    const { consultar, orcamento } = await ambiente();
    const depois = new Date(orcamento.tokenExpiraEm.getTime() + 1000);
    await expect(
      consultar.porToken(orcamento.tokenAprovacao, depois),
    ).rejects.toThrow(TokenExpiradoError);
  });

  it('processar aprova ou recusa (com motivo) e devolve a página de resultado', async () => {
    const a = await ambiente();
    const ok = await a.aprovacao.processar(
      { token: a.orcamento.tokenAprovacao, acao: 'aprovar' },
      {},
    );
    expect(ok).toContain('Orçamento aprovado');

    const b = await ambiente();
    const nok = await b.aprovacao.processar(
      { token: b.orcamento.tokenAprovacao, acao: 'recusar' },
      { motivo: 'caro' },
    );
    expect(nok).toContain('Orçamento recusado');
    expect((await b.repo.buscarPorId(b.orcamento.id))?.motivoRecusa).toBe(
      'caro',
    );
  });

  it('processar sem body não quebra na recusa', async () => {
    const { aprovacao, orcamento } = await ambiente();
    const html = await aprovacao.processar(
      { token: orcamento.tokenAprovacao, acao: 'recusar' },
      undefined as never,
    );
    expect(html).toContain('recusado');
  });
});

describe('páginas', () => {
  it('confirmação de recusa tem campo de motivo; erro escapa a mensagem', () => {
    const o = novoOrcamento();
    expect(paginaConfirmacao(o, 't', 'recusar')).toContain('name="motivo"');
    expect(paginaConfirmacao(o, 't', 'aprovar')).not.toContain('name="motivo"');
    expect(paginaResultado(o, 'recusar')).toContain('Entendido');
    expect(paginaErro('<b>')).toContain('&lt;b&gt;');
  });
});

describe('OrcamentoExceptionFilter', () => {
  function chamar(error: OrcamentoError, path: string) {
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
      type: jest.fn().mockReturnThis(),
      send: jest.fn(),
    };
    const host = {
      switchToHttp: () => ({
        getResponse: () => res,
        getRequest: () => ({ path }),
      }),
    } as unknown as ArgumentsHost;
    new OrcamentoExceptionFilter().catch(error, host);
    return res;
  }

  it.each([
    [new OrcamentoInvalidoError('x'), 422],
    [new OrcamentoNaoEncontradoError('x'), 404],
    [new TransicaoInvalidaError('APROVADO', 'aprovar'), 409],
    [new TokenInvalidoError(), 400],
    [new TokenExpiradoError(), 410],
    [new OrcamentoAtivoExistenteError('os-1'), 409],
  ])('mapeia %p para %i em JSON', (erro, status) => {
    const res = chamar(erro, '/orcamentos/1');
    expect(res.status).toHaveBeenCalledWith(status);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: status, error: erro.code }),
    );
  });

  it('nas rotas /aprovacao responde com página HTML', () => {
    const res = chamar(new TokenExpiradoError(), '/aprovacao/confirmar');
    expect(res.status).toHaveBeenCalledWith(410);
    expect(res.type).toHaveBeenCalledWith('html');
    expect(res.send).toHaveBeenCalledWith(
      expect.stringContaining('Link expirado'),
    );
  });
});
