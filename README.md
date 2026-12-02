# billing

Serviço Billing do Tech Challenge FIAP (Fase 4): gera o orçamento da OS, envia ao cliente para aprovação e participa da saga orquestrada (o orquestrador fica no OS Service). NestJS 11 + TypeScript, mensageria por SQS, Postgres via Prisma 7. Nasceu do template de microsserviço.

Outbox e idempotência são portas com implementação em memória (dev e testes) e em Postgres (quando há `DATABASE_URL`). O código programa contra interfaces e nunca toca no SDK da AWS.

## Domínio de orçamento

Resumo; a documentação completa é o KAN-103. Contrato de mensagens: [docs/contrato-mensagens.md](docs/contrato-mensagens.md) (PROPOSTA, pendente de validação no KAN-84; nomes e tipos em `src/contracts/`).

- Clean Architecture em `src/orcamento/{domain,application,infrastructure,presentation}`: entidade `Orcamento` pura, portas (`OrcamentoRepository`, `UnitOfWork`, `NotificadorDeOrcamento`), casos de uso (Gerar, Aprovar, Recusar, Cancelar, Consultar) e handlers de mensagem.
- Comandos: `billing.gerar-orcamento` e `billing.cancelar-orcamento` (fila `billing.commands`). Respostas em `orchestrator.replies`: `orcamento-gerado`, `-aprovado`, `-recusado`, `-cancelado`, `-falhou`.
- Estados: `PENDENTE_APROVACAO -> APROVADO | RECUSADO | CANCELADO`. Um orçamento ativo por OS; valores em centavos.
- Ao gerar, o cliente recebe um e-mail com os links de aprovar/recusar (Resend se `RESEND_API_KEY` existir; senão só log). A falha no envio não desfaz o orçamento.
- A escrita de domínio e a resposta no outbox acontecem na mesma transação (`UnitOfWork`, `$transaction` interativa do Prisma).
- Persistência: com `DATABASE_URL`, Postgres (tabelas `orcamento`, `orcamento_item`, `pagamento`, `estorno`, `outbox_message`, `processed_message`); sem ela, tudo em memória. Migrations em `prisma/migrations` (`npx prisma migrate deploy`; em produção, `k8s/jobs/30-migrate-job.yaml`).
- HTTP (Swagger em `/docs`): `GET /orcamentos/:id`, `GET /orcamentos?osId=`, e o fluxo do link do e-mail (`GET /aprovacao/confirmar`, `POST /aprovacao/processar`), igual ao do app-oficina. Rotas públicas; a autenticação é do API Gateway (KAN-90).

## Pagamento e Mercado Pago

Módulo `src/pagamento` (mesma estrutura em camadas). `billing.cobrar` cria um `Pagamento` para um orçamento APROVADO e a cobrança no Mercado Pago (Checkout Pro); o cliente paga no link e o Mercado Pago avisa por `POST /webhooks/mercado-pago`, que confirma ou recusa o pagamento e responde `billing.pagamento-confirmado`/`-recusado` na saga. Contrato em [docs/contrato-mensagens.md](docs/contrato-mensagens.md). Sem `MERCADO_PAGO_ACCESS_TOKEN` o serviço usa um gateway fake em memória (dev e testes).

### Estorno (compensação da saga)

`billing.estornar-pagamento` `{ osId, motivo? }` estorna por inteiro o pagamento PAGO da OS (`POST /v1/payments/{id}/refunds`, com `X-Idempotency-Key: estorno-<pagamentoId>`), grava o estorno (tabela `estorno`), marca o pagamento ESTORNADO e responde `billing.pagamento-estornado`. É idempotente (já estornado responde de novo sem chamar o MP) e, sem pagamento PAGO, cancela o PENDENTE e responde com valor 0 para a compensação terminar.

Falhas do MP (rede, 5xx, 429) são retentadas no handler com backoff exponencial (`ESTORNO_MAX_TENTATIVAS`, `ESTORNO_BACKOFF_MS`). Esgotadas, ou em 4xx, o handler lança: a mensagem não é apagada e o redrive manda para a DLQ (o `maxReceiveCount` da fila fica no Terraform do KAN-88). A chamada ao MP é feita fora da transação do banco.

### Mercado Pago (sandbox)

1. Crie uma conta em [mercadopago.com.br/developers](https://www.mercadopago.com.br/developers) e, em **Suas integrações**, uma aplicação (produto Checkout Pro).
2. Em **Credenciais de teste**, copie o *Access Token* de teste para `MERCADO_PAGO_ACCESS_TOKEN` (nunca versione; em produção vai no Secret `billing-secrets`).
3. Em **Webhooks > Configurar notificações** (modo de teste), informe a URL pública `https://<api-gateway>/webhooks/mercado-pago` (a URL pública vem do KAN-90; localmente use um túnel como ngrok), marque o evento **Pagamentos** e copie a *assinatura secreta* para `MERCADO_PAGO_WEBHOOK_SECRET`. Defina também `MERCADO_PAGO_NOTIFICATION_URL` com a mesma URL e `MERCADO_PAGO_SANDBOX=true`.
4. Em **Contas de teste**, crie dois usuários: um **vendedor** (dono da aplicação) e um **comprador**.
5. Validação manual: envie `billing.cobrar` para um orçamento aprovado, abra o `linkPagamento` da resposta `billing.cobranca-criada`, entre com o usuário de teste **comprador** e pague com um [cartão de teste](https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/additional-content/your-integrations/test/cards) (titular `APRO` aprova, `OTHE` recusa). Acompanhe nos logs a chegada do webhook e, em `orchestrator.replies`, o `billing.pagamento-confirmado` (ou `-recusado`).

Observações: o botão "Simular notificação" do painel envia um `data.id` fictício, que o Mercado Pago não encontra na consulta (o Billing responde 500); use um pagamento real de teste. Em produção, sem `MERCADO_PAGO_WEBHOOK_SECRET` o webhook é recusado.

## Limitações conhecidas

- Aprovação tardia de um pagamento `RECUSADO` quando o orçamento já tem outro pagamento vigente não é confirmada (log de erro): exige conciliação manual.
- A idempotência do dispatcher (`ProcessedMessageStore`) é gravada fora da transação do handler: uma queda entre os dois pode reprocessar a mensagem.

## Arquitetura

Uma fila de comandos por serviço, uma fila de respostas para o orquestrador e uma DLQ por redrive.

```mermaid
flowchart LR
  ORQ[Orquestrador<br/>OS Service] -- comando --> IN[(fila de entrada<br/>billing.commands)]
  IN --> C[SqsConsumer]
  C --> D[MessageDispatcher<br/>SagaContext + idempotência]
  D --> H[MessageHandler]
  H -- grava --> O[(OutboxStore)]
  D -- has / markProcessed --> P[(ProcessedMessageStore)]
  O --> R[OutboxRelay]
  R --> PUB[MessagePublisher]
  PUB -- resposta --> REP[(orchestrator.replies)]
  IN -. falhas, redrive .-> DLQ[(DLQ)]
```

Portas (classes abstratas, usadas como token de DI):

| Porta | Para que serve | Implementação do template |
| --- | --- | --- |
| `MessagePublisher` | publicar um envelope em um destino lógico | `SqsMessagePublisher` / `InMemoryMessageBus` |
| `OutboxStore` | transactional outbox (`add`, `pullPending`, `markPublished`) | `InMemoryOutboxStore` |
| `ProcessedMessageStore` | idempotência (`has`, `markProcessed`) | `InMemoryProcessedMessageStore` |
| `MessageHandler` | trata um tipo de mensagem | você implementa |

Fluxo de uma mensagem: o consumer entrega o envelope ao `MessageDispatcher`, que abre o `SagaContext` (sagaId e correlationId, usados pelo logger), ignora mensagens já processadas, chama o handler do `type` e marca como processada. Tipo sem handler: warn e descarte. Erro do handler: a mensagem NÃO é apagada do SQS e, após o `maxReceiveCount`, o redrive manda para a DLQ.

Handlers não publicam direto: gravam no outbox e o `OutboxRelay` publica (at-least-once). Por isso o consumidor sempre deduplica pelo `messageId`.

### Envelope

```ts
{ messageId, type, version, sagaId, correlationId, occurredAt, payload }
```

Crie com `createEnvelope(type, payload, { sagaId, correlationId, version? })`.

### Destinos lógicos

`publish('billing.commands', envelope)` usa o nome lógico. No driver `sqs` ele vira a env `MESSAGING_QUEUE_BILLING_COMMANDS` (maiúsculas, `.` e `-` viram `_`). No driver `memory` o nome lógico é usado direto. A fila de entrada do serviço usa `MESSAGING_INBOUND_QUEUE` (nome lógico) e `MESSAGING_INBOUND_QUEUE_URL`.

## Criando um serviço novo a partir do template

1. No GitHub: **Use this template** e crie o repositório do serviço; clone.
2. `scripts/rename-service.sh <nome-do-servico>` troca `billing` pelo nome novo em todo o repo (código, k8s, README, workflow).
3. Apague o módulo de exemplo/domínio que não for seu (aqui o domínio é `src/orcamento`).
4. Implemente `OutboxStore` e `ProcessedMessageStore` para o banco do serviço e troque os providers no `MessagingModule.forRoot()` (no Billing: `forRoot({ database: true })` usa `PrismaOutboxStore` e `PrismaProcessedMessageStore`). Grave `add` do outbox e `markProcessed` na mesma transação dos efeitos do handler sempre que o banco permitir.
5. Escreva os handlers (`implements MessageHandler`) e registre-os no módulo do serviço, explicitamente:

   ```ts
   @Module({ imports: [MessagingModule.forFeature([GerarOrcamentoHandler])] })
   export class OrcamentoModule {}
   ```

   Opção escolhida: registro explícito via `forFeature`, sem decorator/reflection. Um handler por `type`; duplicado falha no boot.
6. Ajuste os nomes das filas em `.env.example` e `k8s/10-configmap.yaml`.

## Variáveis de ambiente

Ver `.env.example`.

| Env | Default | Descrição |
| --- | --- | --- |
| `PORT` | `3000` | porta HTTP |
| `LOG_LEVEL` | `info` | nível do pino |
| `OTEL_SERVICE_NAME` | `billing` | nome no log e nos traces |
| `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_TRACES_EXPORTER=console` | desligado | exporter de traces |
| `MESSAGING_DRIVER` | `memory` | `memory` ou `sqs` |
| `MESSAGING_INBOUND_QUEUE` | `billing.commands` | nome lógico da fila de entrada |
| `MESSAGING_INBOUND_QUEUE_URL` | - | URL da fila de entrada (sqs) |
| `MESSAGING_QUEUE_<NOME>` | - | URL de cada fila de destino (sqs) |
| `OUTBOX_POLL_INTERVAL_MS` | `1000` | intervalo do relay do outbox |
| `DATABASE_URL` | - | Postgres; sem ela o serviço usa tudo em memória (com `NODE_ENV=production` é obrigatória: o boot falha sem ela) |
| `APP_URL` | `http://localhost:3000` | base pública dos links de aprovar/recusar do e-mail |
| `RESEND_API_KEY` | - | habilita o e-mail via Resend; sem ela só loga |
| `EMAIL_FROM` | `Oficina <onboarding@resend.dev>` | remetente do e-mail |
| `MERCADO_PAGO_ACCESS_TOKEN` | - | habilita o Mercado Pago real; sem ele usa o gateway fake |
| `MERCADO_PAGO_WEBHOOK_SECRET` | - | secret da assinatura do webhook (obrigatório em produção) |
| `MERCADO_PAGO_NOTIFICATION_URL` | - | URL pública do webhook enviada ao MP em cada cobrança |
| `MERCADO_PAGO_SANDBOX` | `false` | `true` usa o `sandbox_init_point` como link |
| `MERCADO_PAGO_TIMEOUT_MS` | `10000` | timeout das chamadas ao Mercado Pago |
| `ESTORNO_MAX_TENTATIVAS` | `3` | tentativas do estorno no Mercado Pago |
| `ESTORNO_BACKOFF_MS` | `500` | espera antes da 2ª tentativa; dobra a cada nova |
| `AWS_REGION` | - | região do cliente SQS (sqs) |

## Rodando local

```bash
cp .env.example .env   # opcional; o default já é MESSAGING_DRIVER=memory, sem banco
npm ci
npx prisma generate    # gera o client do Prisma (necessário para build/testes)
npm run start:dev
```

Sem `DATABASE_URL` o serviço sobe com tudo em memória. Com Postgres: defina `DATABASE_URL` e rode `npx prisma migrate deploy`.

- Swagger: `http://localhost:3000/docs` (JSON em `/docs-json`)
- Health: `GET /health/live` e `GET /health/ready` (inclui o driver de mensageria ativo)
- Docker: `docker compose up --build` (só a API, driver memory, sem banco)

## Testes

```bash
npx prisma generate
npm run lint
npm run build
npm run test:cov   # unitários, threshold global de 80%
npm run test:e2e   # test/*.e2e-spec.ts: comandos -> respostas em orchestrator.replies, aprovação/recusa por HTTP (driver memory, sem banco)
```

Em testes, `InMemoryMessageBus.published` guarda tudo o que foi publicado e `OutboxRelay.flush()` drena o outbox na hora (o timer não precisa rodar).

## Branch e CI

- PR obrigatório na `main`, com 1 aprovação e merge por squash.
- Checks obrigatórios (nomes fixos, não renomeie): `Lint`, `Build`, `Testes`, `Build da imagem Docker`.
- SonarCloud, push no ECR e deploy no EKS entram pelo workflow reutilizável (KAN-87).
- Manifestos em `k8s/`; o namespace `tech-challenge` é placeholder, quem define é a plataforma.
