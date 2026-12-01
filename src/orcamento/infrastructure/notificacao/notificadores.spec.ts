import { novoOrcamento } from '../../testing/helpers';
import { Logger } from '@nestjs/common';
import { LogNotificador, mascararToken } from './log-notificador';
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
  it('não envia nada, só registra: destinatário e orçamento, sem o token', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    const p = pedido();
    await expect(
      new LogNotificador().enviarParaAprovacao(p),
    ).resolves.toBeUndefined();
    const msg = String(log.mock.calls[0][0]);
    expect(msg).toContain('maria@example.com');
    expect(msg).toContain(p.orcamento.id);
    expect(msg).toContain('token=***');
    expect(msg).not.toContain('token=t&');
    log.mockRestore();
  });

  it('mascara o valor do token nos links', () => {
    expect(mascararToken('http://x/a?token=abc%20d&acao=aprovar')).toBe(
      'http://x/a?token=***&acao=aprovar',
    );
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
