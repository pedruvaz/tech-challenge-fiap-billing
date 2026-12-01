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

Cria o orçamento em `PENDENTE_APROVACAO` (total = soma de `quantidade x precoUnitarioCentavos`), responde `billing.orcamento-gerado` e envia o e-mail de aprovação ao cliente. Se a OS já tem orçamento ativo (pendente ou aprovado), devolve o existente (responde de novo, sem novo e-mail).

### `billing.cancelar-orcamento` (compensação)

```ts
{ osId: string; motivo?: string }
```

Cancela o orçamento ativo da OS (pendente ou aprovado). Idempotente. Orçamento aprovado com pagamento é tema de estorno (KAN-102): aqui só passa para `CANCELADO`. Orçamento já recusado não pode ser cancelado (responde `orcamento-falhou`).

### `billing.cobrar`

```ts
{ osId: string; orcamentoId: string }
```

Só para orçamento `APROVADO` da OS. Cria um `Pagamento` `PENDENTE`, cria a cobrança no Mercado Pago (Checkout Pro) e responde `billing.cobranca-criada` com o link de pagamento. Repetido para o mesmo orçamento com pagamento `PENDENTE` ou `PAGO`: responde de novo com o existente, sem chamar o Mercado Pago. Orçamento inexistente, de outra OS ou não aprovado: `billing.cobranca-falhou`. Falha do Mercado Pago (rede, 4xx/5xx) é erro de infraestrutura: a mensagem não é apagada e vai para a DLQ por redrive.

### `billing.estornar-pagamento` (compensação)

```ts
{ osId: string; motivo?: string }
```

Estorno total do `Pagamento` `PAGO` da OS no Mercado Pago (`POST /v1/payments/{id}/refunds`, `X-Idempotency-Key: estorno-<pagamentoId>`), registro na tabela `estorno` e `Pagamento` -> `ESTORNADO`; responde `billing.pagamento-estornado`.

- Idempotente: pagamento já `ESTORNADO` responde de novo com os dados gravados, sem chamar o Mercado Pago.
- OS sem pagamento `PAGO`: se há `Pagamento` `PENDENTE`, ele vira `CANCELADO`; em qualquer caso responde `pagamento-estornado` com `valorEstornadoCentavos: 0` (e `mercadoPagoRefundId: null`; `pagamentoId` é `null` se a OS nunca teve pagamento), para a compensação do orquestrador terminar.
- Falha do Mercado Pago: erro de rede, 5xx e 429 são retentados dentro do handler com backoff exponencial (`ESTORNO_MAX_TENTATIVAS`, default 3; `ESTORNO_BACKOFF_MS`, default 500, dobrando). Esgotadas as tentativas, ou em 4xx não retentável, o handler lança: a mensagem NÃO é apagada e, após o `maxReceiveCount` da fila (configurado no Terraform, KAN-88), o redrive a manda para a DLQ. A chamada ao Mercado Pago acontece fora da transação do banco; o resultado é gravado numa transação depois.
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
Aprovar/recusar só em `PENDENTE_APROVACAO` (senão HTTP 409).

## Estados do pagamento

`PENDENTE -> PAGO | RECUSADO | CANCELADO` e `PAGO -> ESTORNADO`. Estados finais não mudam: o mesmo webhook repetido não grava nem publica de novo.

## HTTP (rotas públicas; autenticação é do API Gateway, KAN-90)

Mesmo fluxo de aprovação por e-mail do app-oficina (token de uso único, 7 dias):

- `GET /aprovacao/confirmar?token=&acao=aprovar|recusar`: página de confirmação (400 token inválido, 410 expirado).
- `POST /aprovacao/processar?token=&acao=aprovar|recusar` (`motivo` opcional no corpo, na recusa): registra a decisão (409 se o orçamento não está pendente).
- `GET /orcamentos/:id` e `GET /orcamentos?osId=`: consulta (nunca expõe o token).

### Webhook do Mercado Pago

`POST /webhooks/mercado-pago` (público; quem autentica é a assinatura do Mercado Pago, então o API Gateway deve liberar esta rota sem JWT).

- Valida `x-signature` (`ts=...,v1=...`) e `x-request-id`: HMAC-SHA256 (hex) com `MERCADO_PAGO_WEBHOOK_SECRET` do manifesto `id:<data.id>;request-id:<x-request-id>;ts:<ts>;` (`data.id` da query, em minúsculas se alfanumérico). Inválida ou ausente: 401. Sem secret configurado: recusa (401) em produção, aceita com warn fora dela.
- Só trata `type=payment`; outros tipos: 200 sem fazer nada.
- Não confia no corpo: consulta o pagamento na API do Mercado Pago e localiza o `Pagamento` pelo `external_reference`. `approved` confirma; `rejected`/`cancelled` recusam; outros status: 200 sem efeito. Pagamento desconhecido: 200 com warn (o MP reenviaria para sempre). Valor aprovado diferente do cobrado: não confirma (log de erro). Erro na consulta ao MP: 500 (o MP reenvia).
