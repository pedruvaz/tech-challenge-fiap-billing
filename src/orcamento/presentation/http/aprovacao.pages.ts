import {
  escapeHtml,
  formatarReais,
} from '../../infrastructure/notificacao/html';
import type { Orcamento } from '../../domain/orcamento.entity';

type Acao = 'aprovar' | 'recusar';

function layout(titulo: string, corpo: string): string {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1.0">
  <title>${escapeHtml(titulo)}</title>
  <style>
    body { font-family: Arial, Helvetica, sans-serif; background: #f4f6f8; display: flex; justify-content: center; padding: 24px; }
    .card { background: #fff; border-radius: 16px; box-shadow: 0 4px 24px rgba(0,0,0,.1); max-width: 480px; width: 100%; padding: 32px; }
    h1 { font-size: 22px; color: #1e293b; }
    .valor { font-size: 30px; font-weight: 800; }
    textarea { width: 100%; box-sizing: border-box; margin: 8px 0 16px; }
    button { width: 100%; border: 0; border-radius: 10px; padding: 14px; font-size: 16px; font-weight: 700; color: #fff; cursor: pointer; }
    .muted { font-size: 12px; color: #94a3b8; }
  </style>
</head>
<body><div class="card">${corpo}</div></body>
</html>`;
}

export function paginaConfirmacao(
  orcamento: Orcamento,
  token: string,
  acao: Acao,
): string {
  const aprovando = acao === 'aprovar';
  const cor = aprovando ? '#16a34a' : '#dc2626';
  const motivo = aprovando
    ? ''
    : '<label>Motivo (opcional)<textarea name="motivo" rows="3" maxlength="500"></textarea></label>';
  const action = `/aprovacao/processar?token=${encodeURIComponent(token)}&acao=${acao}`;
  return layout(
    aprovando ? 'Aprovar orçamento' : 'Recusar orçamento',
    `<h1>Você deseja ${aprovando ? 'aprovar' : 'recusar'} este orçamento?</h1>
<p>Olá, <strong>${escapeHtml(orcamento.clienteNome)}</strong>!</p>
<p>OS <strong>#${escapeHtml(orcamento.osId.slice(0, 8).toUpperCase())}</strong></p>
<p class="valor">${formatarReais(orcamento.valorTotalCentavos)}</p>
<form method="POST" action="${escapeHtml(action)}">
  ${motivo}
  <button type="submit" style="background:${cor}">Confirmar ${aprovando ? 'aprovação' : 'recusa'}</button>
</form>
<p class="muted">Ação irreversível. Este link só pode ser usado uma vez.</p>`,
  );
}

export function paginaResultado(orcamento: Orcamento, acao: Acao): string {
  const aprovado = acao === 'aprovar';
  return layout(
    aprovado ? 'Orçamento aprovado' : 'Orçamento recusado',
    `<h1>${aprovado ? 'Orçamento aprovado!' : 'Orçamento recusado'}</h1>
<p>${
      aprovado
        ? 'Recebemos a sua aprovação. A oficina já foi avisada.'
        : 'Entendido. Se quiser discutir alternativas, fale com a oficina.'
    }</p>
<p>OS <strong>#${escapeHtml(orcamento.osId.slice(0, 8).toUpperCase())}</strong> — ${formatarReais(orcamento.valorTotalCentavos)}</p>
<p class="muted">Você já pode fechar esta página.</p>`,
  );
}

export function paginaErro(mensagem: string): string {
  return layout(
    'Não foi possível concluir',
    `<h1>Não foi possível concluir</h1><p>${escapeHtml(mensagem)}</p>`,
  );
}

export function paginaExpirado(): string {
  return layout(
    'Link expirado',
    `<h1>Link expirado</h1>
<p>O prazo para responder a este orçamento terminou. Fale com a oficina para receber um novo link.</p>`,
  );
}

const DECISAO: Record<
  Exclude<Orcamento['status'], 'PENDENTE_APROVACAO'>,
  string
> = {
  APROVADO: 'aprovado',
  RECUSADO: 'recusado',
  CANCELADO: 'cancelado',
};

// Orçamento que não está mais pendente: informa a decisão já tomada em vez do
// formulário de confirmação.
export function paginaDecisaoTomada(orcamento: Orcamento): string {
  const decisao =
    orcamento.status === 'PENDENTE_APROVACAO'
      ? 'pendente'
      : DECISAO[orcamento.status];
  return layout(
    'Orçamento já respondido',
    `<h1>Este orçamento já foi ${escapeHtml(decisao)}</h1>
<p>OS <strong>#${escapeHtml(orcamento.osId.slice(0, 8).toUpperCase())}</strong> — ${formatarReais(orcamento.valorTotalCentavos)}</p>
<p class="muted">Nenhuma ação é necessária. Em caso de dúvida, fale com a oficina.</p>`,
  );
}
