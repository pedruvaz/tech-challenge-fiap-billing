import { Injectable } from '@nestjs/common';
import { Resend } from 'resend';
import {
  NotificadorDeOrcamento,
  type PedidoDeAprovacao,
} from '../../application/ports/notificador-de-orcamento';
import { escapeHtml, formatarReais } from './html';

// Adapter de e-mail via Resend (ativo quando RESEND_API_KEY está definido).
@Injectable()
export class ResendNotificador extends NotificadorDeOrcamento {
  private readonly resend = new Resend(process.env.RESEND_API_KEY);

  async enviarParaAprovacao(pedido: PedidoDeAprovacao): Promise<void> {
    const { error } = await this.resend.emails.send({
      from: process.env.EMAIL_FROM ?? 'Oficina <onboarding@resend.dev>',
      to: pedido.orcamento.clienteEmail,
      subject: 'Orçamento da sua OS disponível para aprovação',
      html: ResendNotificador.template(pedido),
    });
    if (error) throw new Error(`Resend: ${error.message}`);
  }

  static template({ orcamento, linkAprovar, linkRecusar }: PedidoDeAprovacao) {
    const linhas = orcamento.itens
      .map(
        (i) =>
          `<tr><td style="padding:6px 0;">${escapeHtml(i.descricao)} (${i.tipo === 'SERVICO' ? 'serviço' : 'peça'}) x${i.quantidade}</td><td style="padding:6px 0;text-align:right;">${formatarReais(i.quantidade * i.precoUnitarioCentavos)}</td></tr>`,
      )
      .join('');
    const osCurto = escapeHtml(orcamento.osId.slice(0, 8).toUpperCase());
    return `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="UTF-8"></head>
<body style="font-family:Arial,Helvetica,sans-serif;background:#f4f6f8;padding:24px;">
  <div style="max-width:600px;margin:0 auto;background:#fff;border-radius:12px;padding:32px;">
    <h1 style="font-size:22px;color:#1e293b;">Orçamento disponível</h1>
    <p>Olá, <strong>${escapeHtml(orcamento.clienteNome)}</strong>! O orçamento da OS <strong>#${osCurto}</strong> está aguardando a sua aprovação.</p>
    <table style="width:100%;border-collapse:collapse;border-top:1px solid #e2e8f0;">${linhas}</table>
    <p style="font-size:20px;"><strong>Total: ${formatarReais(orcamento.valorTotalCentavos)}</strong></p>
    <p>
      <a href="${escapeHtml(linkAprovar)}" style="background:#16a34a;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;">Aprovar</a>
      &nbsp;
      <a href="${escapeHtml(linkRecusar)}" style="color:#dc2626;padding:10px 18px;border:2px solid #dc2626;border-radius:8px;text-decoration:none;">Recusar</a>
    </p>
    <p style="font-size:12px;color:#94a3b8;">Este link é válido por 7 dias e a resposta só pode ser dada uma vez. Se você não solicitou este orçamento, ignore este e-mail.</p>
  </div>
</body>
</html>`;
  }
}
