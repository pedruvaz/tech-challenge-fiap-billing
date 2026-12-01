import { novoOrcamento } from '../../testing/helpers';
import { LogNotificador } from './log-notificador';
import { escapeHtml, formatarReais } from './html';

const send = jest.fn();
jest.mock('resend', () => ({
  Resend: jest.fn().mockImplementation(() => ({ emails: { send } })),
}));

import { ResendNotificador } from './resend-notificador';

const pedido = () => ({
  orcamento: novoOrcamento({ clienteNome: '<b>Maria</b>' }),
  linkAprovar: 'http://x/a?token=t&acao=aprovar',
  linkRecusar: 'http://x/a?token=t&acao=recusar',
});

describe('ResendNotificador', () => {
  beforeEach(() => send.mockReset());

  it('envia o e-mail ao cliente com resumo e links, escapando o HTML', async () => {
    send.mockResolvedValue({ data: { id: '1' }, error: null });
    const p = pedido();
    await new ResendNotificador().enviarParaAprovacao(p);

    const arg = send.mock.calls[0][0];
    expect(arg.to).toBe('maria@example.com');
    expect(arg.from).toContain('onboarding@resend.dev');
    expect(arg.html).toContain('&lt;b&gt;Maria&lt;/b&gt;');
    expect(arg.html).not.toContain('<b>Maria</b>');
    expect(arg.html).toContain('Troca de óleo');
    expect(arg.html).toContain('acao=aprovar');
    expect(arg.html).toContain('acao=recusar');
    expect(arg.html).toContain(formatarReais(20000));
  });

  it('lança quando o Resend devolve erro', async () => {
    send.mockResolvedValue({
      data: null,
      error: { message: 'chave inválida' },
    });
    await expect(
      new ResendNotificador().enviarParaAprovacao(pedido()),
    ).rejects.toThrow('Resend: chave inválida');
  });
});

describe('LogNotificador', () => {
  it('não envia nada, só registra', async () => {
    await expect(
      new LogNotificador().enviarParaAprovacao(pedido()),
    ).resolves.toBeUndefined();
  });
});

describe('html', () => {
  it('escapa caracteres especiais e formata centavos em reais', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
    expect(formatarReais(1234)).toMatch(/R\$\s?12,34/);
  });
});
