# Contrato de mensagens do Billing

> **PROPOSTA do Billing, pendente de validação no KAN-84.** O contrato da saga
> ainda não foi escrito; o que está aqui é o que o Billing implementa hoje. Os
> nomes e formatos vivem em um único lugar do código, `src/contracts/mensagens.ts`:
> ajustar o contrato depois é mexer nele (e neste documento).

## Convenções

- Envelope (o do template): `{ messageId, type, version: 1, sagaId, correlationId, occurredAt, payload }`.
- Fila de entrada lógica: `billing.commands`. Respostas: `orchestrator.replies`.
- Valores monetários em **centavos** (inteiro).
- Respostas saem pelo outbox, gravadas na mesma transação da escrita de domínio, e herdam `sagaId`/`correlationId` do comando. Entrega at-least-once: quem consome deduplica por `messageId`.
- Comandos são idempotentes por `messageId` (store de mensagens processadas) e, no domínio, por OS.
- Payload inválido **não** vai para a DLQ: o Billing responde `billing.orcamento-falhou` e consome a mensagem.

## Comandos consumidos

### `billing.gerar-orcamento`

```ts
{
  osId: string;
  cliente: { nome: string; email: string };
  itens: Array<{
    tipo: 'SERVICO' | 'PECA';
    referenciaId: string;
    descricao: string;
    quantidade: number;            // inteiro >= 1
    precoUnitarioCentavos: number; // inteiro >= 0
  }>;                              // ao menos 1
}
```

Cria o orçamento em `PENDENTE_APROVACAO` (total = soma de `quantidade x precoUnitarioCentavos`), responde `billing.orcamento-gerado` e envia o e-mail de aprovação ao cliente. Se a OS já tem orçamento ativo (pendente ou aprovado), devolve o existente e responde de novo. Se o existente ainda está pendente, o e-mail de aprovação é reenviado (com token novo, se o anterior expirou). A unicidade de ativo por OS é garantida por índice único parcial no banco.

Limites (violação responde `billing.orcamento-falhou`): `quantidade` e `precoUnitarioCentavos` até 2147483647 (e o produto por item e o total também); `descricao` até 500 caracteres, `cliente.nome` 200, `cliente.email` 320, `osId` e `referenciaId` 100.

### `billing.cancelar-orcamento` (compensação)

```ts
{ osId: string; motivo?: string }
```

Cancela o orçamento ativo da OS (pendente ou aprovado). Idempotente. Orçamento aprovado com pagamento é tema de estorno (KAN-102): aqui só passa para `CANCELADO`. Orçamento já recusado conta como compensação satisfeita: responde `orcamento-cancelado` (com o `orcamentoId`) sem mudar o estado, que continua `RECUSADO`.

### `billing.cobrar`

```ts
{ osId: string; orcamentoId: string }
```

Só para orçamento `APROVADO` da OS. Em duas transações: (1) cria o `Pagamento` `PENDENTE` (sem link; o índice único parcial garante um pagamento `PENDENTE` ou `PAGO` por orçamento); depois (2) cria a cobrança no Mercado Pago (Checkout Pro) com o `pagamentoId` como `external_reference` e `X-Idempotency-Key`, grava o link e responde `billing.cobranca-criada`. Repetido para o mesmo orçamento com pagamento `PENDENTE` (com link) ou `PAGO`: responde de novo com o existente, sem chamar o Mercado Pago. Se a chamada ao Mercado Pago falhou antes, o `PENDENTE` sem link é reaproveitado e a preferência é criada de novo (a mesma chave de idempotência devolve a mesma preferência). Corrida na criação: quem perde a unicidade relê e devolve o vencedor. Orçamento inexistente, de outra OS ou não aprovado: `billing.cobranca-falhou`. Falha do Mercado Pago (rede, 4xx/5xx) é erro de infraestrutura: a mensagem não é apagada e vai para a DLQ por redrive.

### `billing.estornar-pagamento` (compensação)

```ts
{ osId: string; motivo?: string }
```

Estorno total do `Pagamento` `PAGO` da OS no Mercado Pago (`POST /v1/payments/{id}/refunds`, `X-Idempotency-Key: estorno-<pagamentoId>`), registro na tabela `estorno` e `Pagamento` -> `ESTORNADO`; responde `billing.pagamento-estornado`.

- Idempotente: pagamento já `ESTORNADO` responde de novo com os dados gravados, sem chamar o Mercado Pago.
- OS sem pagamento `PAGO`: se há `Pagamento` `PENDENTE`, ele vira `CANCELADO`; em qualquer caso responde `pagamento-estornado` com `valorEstornadoCentavos: 0` (e `mercadoPagoRefundId: null`; `pagamentoId` é `null` se a OS nunca teve pagamento), para a compensação do orquestrador terminar.
- Falha do Mercado Pago: erro de rede, 5xx e 429 são retentados dentro do handler com backoff exponencial (`ESTORNO_MAX_TENTATIVAS`, default 3; `ESTORNO_BACKOFF_MS`, default 500, dobrando). Em 4xx não retentável, antes de desistir o handler consulta o pagamento no Mercado Pago: se o status for `refunded` ou `charged_back` (já estornado, p. ex. pelo painel), grava o estorno com `mercadoPagoRefundId` nulo e responde `pagamento-estornado`. Esgotadas as tentativas, ou em 4xx não retentável com o pagamento ainda não estornado, o handler lança: a mensagem NÃO é apagada e, após o `maxReceiveCount` da fila (configurado no Terraform, KAN-88), o redrive a manda para a DLQ. A chamada ao Mercado Pago acontece fora da transação do banco; o resultado é gravado numa transação depois.
- Payload inválido não vai para a DLQ: responde `billing.estorno-falhou`.

## Respostas publicadas

| Tipo | Payload |
| --- | --- |
| `billing.orcamento-gerado` | `{ orcamentoId, osId, valorTotalCentavos, itens }` |
| `billing.orcamento-aprovado` | `{ orcamentoId, osId, valorTotalCentavos }` |
| `billing.orcamento-recusado` | `{ orcamentoId, osId, motivo? }` |
| `billing.orcamento-cancelado` | `{ orcamentoId: string \| null, osId }` |
| `billing.orcamento-falhou` | `{ osId: string \| null, motivo }` |
| `billing.cobranca-criada` | `{ pagamentoId, osId, orcamentoId, valorCentavos, linkPagamento }` |
| `billing.cobranca-falhou` | `{ osId: string \| null, orcamentoId: string \| null, motivo }` |
| `billing.pagamento-confirmado` | `{ pagamentoId, osId, orcamentoId, valorCentavos, mercadoPagoPaymentId }` |
| `billing.pagamento-recusado` | `{ pagamentoId, osId, orcamentoId, motivo }` |
| `billing.pagamento-estornado` | `{ pagamentoId: string \| null, osId, valorEstornadoCentavos, mercadoPagoRefundId: string \| null }` |
| `billing.estorno-falhou` | `{ osId: string \| null, motivo }` |

- `orcamentoId` é `null` em `orcamento-cancelado` quando a OS não tinha orçamento (a compensação está satisfeita).
- `osId` é `null` em `orcamento-falhou` quando o payload inválido não trazia uma OS.
- `osId`/`orcamentoId` são `null` em `cobranca-falhou` quando o payload inválido não os trazia.
- `pagamento-confirmado` e `pagamento-recusado` nascem do webhook do Mercado Pago (HTTP) e usam o `sagaId`/`correlationId` do `billing.cobrar` que criou o pagamento (guardados no `Pagamento`).
- `orcamento-aprovado` e `orcamento-recusado` nascem da decisão do cliente (HTTP) e usam o `sagaId`/`correlationId` do comando que gerou o orçamento.

## Estados

`PENDENTE_APROVACAO -> APROVADO | RECUSADO | CANCELADO` e `APROVADO -> CANCELADO`.
Aprovar/recusar só em `PENDENTE_APROVACAO` (senão HTTP 409). As transições são condicionais no banco (compare-and-set pelo status lido): se outro processo mudou o orçamento no meio, quem perde recebe o mesmo erro de transição inválida (409 no HTTP, `orcamento-falhou` no comando) e nada é publicado.

## Estados do pagamento

`PENDENTE -> PAGO | RECUSADO | CANCELADO`. O mesmo webhook repetido não grava nem publica de novo. Aprovação tardia (o cliente tentou outro cartão na mesma preferência): `RECUSADO -> PAGO` (publica `pagamento-confirmado`) e `CANCELADO -> PAGO`; neste último caso não se publica `pagamento-confirmado`: o Billing enfileira, na mesma transação, o comando `billing.estornar-pagamento` (`{ osId, motivo: 'pagamento recebido após cancelamento' }`) na própria fila de entrada `billing.commands`, com o mesmo `sagaId`/`correlationId` (o handler é do KAN-102; até lá a mensagem é descartada com warn). Se o orçamento já tem outro pagamento vigente, a aprovação tardia não muda nada (log de erro, conciliação manual).

## HTTP (rotas públicas; autenticação é do API Gateway, KAN-90)

Mesmo fluxo de aprovação por e-mail do app-oficina (token de uso único, 7 dias):

- `GET /aprovacao/confirmar?token=&acao=aprovar|recusar`: página de confirmação; se o orçamento já não está pendente, a página informa a decisão tomada (aprovado/recusado/cancelado) em vez do formulário (400 token inválido, 410 página de link expirado).
- `POST /aprovacao/processar?token=&acao=aprovar|recusar` (`motivo` opcional no corpo, na recusa): registra a decisão (409 se o orçamento não está pendente).
- `GET /orcamentos/:id` e `GET /orcamentos?osId=`: consulta (nunca expõe o token).

### Webhook do Mercado Pago

`POST /webhooks/mercado-pago` (público; quem autentica é a assinatura do Mercado Pago, então o API Gateway deve liberar esta rota sem JWT).

- Valida `x-signature` (`ts=...,v1=...`) e `x-request-id`: HMAC-SHA256 (hex) com `MERCADO_PAGO_WEBHOOK_SECRET` do manifesto `id:<data.id>;request-id:<x-request-id>;ts:<ts>;` (`data.id` da query, em minúsculas se alfanumérico). Inválida ou ausente: 401. Sem secret configurado: recusa (401) em produção, aceita com warn fora dela.
- Só trata `type=payment`; outros tipos: 200 sem fazer nada.
- Não confia no corpo: consulta o pagamento na API do Mercado Pago e localiza o `Pagamento` pelo `external_reference`. `approved` confirma; `rejected`/`cancelled` recusam; outros status: 200 sem efeito. Pagamento desconhecido: 200 com warn (o MP reenviaria para sempre). Valor aprovado diferente do cobrado: não confirma (log de erro). Erro na consulta ao MP: 500 (o MP reenvia).
