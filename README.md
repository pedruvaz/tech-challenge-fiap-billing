# Billing

Serviço Billing do Tech Challenge FIAP (Fase 4). Gera o orçamento de uma ordem de serviço (OS), envia ao cliente para aprovação, cobra o valor aprovado no Mercado Pago e, quando a saga precisa voltar atrás, cancela o orçamento ou estorna o pagamento.

Stack: NestJS 11, TypeScript, Prisma 7 sobre Postgres, mensageria por SQS, Mercado Pago (Checkout Pro). Sem `DATABASE_URL` e sem credenciais do Mercado Pago o serviço roda inteiro em memória, o que dá um ambiente local e testes sem nenhuma dependência externa.

## Sumário

- [Papel do Billing na saga](#papel-do-billing-na-saga)
- [Arquitetura do serviço](#arquitetura-do-serviço)
- [Comandos e respostas](#comandos-e-respostas)
- [Integração com o Mercado Pago](#integração-com-o-mercado-pago)
- [Persistência e outbox](#persistência-e-outbox)
- [Idempotência](#idempotência)
- [API HTTP, Swagger e Postman](#api-http-swagger-e-postman)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [Como rodar](#como-rodar)
- [Como testar](#como-testar)
- [CI/CD e qualidade](#cicd-e-qualidade)
- [Cobertura de testes](#cobertura-de-testes)
- [Limitações conhecidas](#limitações-conhecidas)

## Papel do Billing na saga

A abertura de uma OS é uma saga **orquestrada**: o orquestrador fica no **OS Service**, que envia comandos para a fila de cada serviço participante e recebe as respostas em `orchestrator.replies`. O Billing é um participante: não decide o rumo da saga, só executa o comando recebido e responde com um evento de sucesso ou de falha.

Pelo lado do Billing a saga tem estes passos:

1. `billing.gerar-orcamento`: cria o orçamento e envia o e-mail com os links de aprovar e recusar (resposta `orcamento-gerado`).
2. O cliente decide pelo link (HTTP): o Billing responde `orcamento-aprovado` ou `orcamento-recusado`.
3. `billing.cobrar` (só para orçamento aprovado): cria a cobrança no Mercado Pago (resposta `cobranca-criada`, com o link de pagamento).
4. O Mercado Pago avisa o resultado por webhook (HTTP): `pagamento-confirmado` ou `pagamento-recusado`.
5. Compensações, quando outro passo da saga falha: `billing.cancelar-orcamento` (`orcamento-cancelado`) e `billing.estornar-pagamento` (`pagamento-estornado`).

```mermaid
sequenceDiagram
  autonumber
  participant O as OS Service (orquestrador)
  participant B as Billing
  participant C as Cliente
  participant MP as Mercado Pago

  O->>B: billing.gerar-orcamento
  B-->>O: orcamento-gerado
  B->>C: e-mail com links de aprovar e recusar
  C->>B: POST /aprovacao/processar (aprovar)
  B-->>O: orcamento-aprovado
  O->>B: billing.cobrar
  B->>MP: cria a preferência (Checkout Pro)
  MP-->>B: link de pagamento
  B-->>O: cobranca-criada (link)
  C->>MP: paga no link
  MP->>B: POST /webhooks/mercado-pago (assinado)
  B->>MP: GET /v1/payments/id (confere o status)
  B-->>O: pagamento-confirmado

  Note over O,B: Compensações (se um passo seguinte da saga falhar)
  O->>B: billing.cancelar-orcamento
  B-->>O: orcamento-cancelado
  O->>B: billing.estornar-pagamento
  B->>MP: POST /v1/payments/id/refunds
  B-->>O: pagamento-estornado
```

Se o cliente recusa, o Billing responde `orcamento-recusado` e a saga termina por aí. Se o pagamento é recusado, o orquestrador decide o que fazer (por exemplo, repetir `billing.cobrar` ou compensar).

## Arquitetura do serviço

Clean Architecture em dois módulos, `src/orcamento` e `src/pagamento`, cada um com `domain` (entidades puras e portas), `application` (casos de uso), `infrastructure` (adapters) e `presentation` (HTTP e handlers de mensagem). A infraestrutura de mensageria (`src/messaging`) é compartilhada.

```mermaid
flowchart LR
  subgraph Externo
    ORQ["OS Service<br/>(orquestrador)"]
    CLI["Cliente<br/>(e-mail e navegador)"]
    MP["Mercado Pago"]
    RESEND["Resend<br/>(e-mail)"]
  end

  subgraph AWS
    INQ[("SQS billing.commands")]
    REP[("SQS orchestrator.replies")]
    DLQ[("DLQ")]
  end

  subgraph Billing
    subgraph Presentation
      CONS["SqsConsumer e MessageDispatcher"]
      HAND["Handlers de comando"]
      HTTP["Controllers HTTP<br/>orçamentos, aprovação, webhook, health"]
    end
    subgraph Application
      UC["Casos de uso<br/>Gerar, Aprovar, Recusar, Cancelar, Consultar,<br/>Cobrar, ProcessarWebhook, Estornar"]
    end
    subgraph Domain
      DOM["Entidades Orcamento, Pagamento, Estorno<br/>e portas (repositórios, UnitOfWork,<br/>GatewayDePagamento, Notificador)"]
    end
    subgraph Infrastructure
      PRISMA["Adapters Prisma<br/>repositórios, UnitOfWork, outbox, idempotência"]
      GW["MercadoPagoGateway"]
      NOT["ResendNotificador"]
      RELAY["OutboxRelay"]
    end
  end

  PG[("Postgres")]

  ORQ -- comandos --> INQ
  INQ --> CONS
  INQ -. redrive .-> DLQ
  CONS --> HAND --> UC
  CLI --> HTTP --> UC
  MP -- webhook --> HTTP
  UC --> DOM
  DOM -. implementada por .-> PRISMA
  DOM -. implementada por .-> GW
  DOM -. implementada por .-> NOT
  PRISMA --> PG
  GW --> MP
  NOT --> RESEND
  PRISMA -- outbox --> RELAY
  RELAY --> REP
  REP --> ORQ
```

Pontos centrais:

- **Portas e adapters.** O domínio e os casos de uso dependem de classes abstratas (`OrcamentoRepository`, `PagamentoRepository`, `UnitOfWork`, `GatewayDePagamento`, `NotificadorDeOrcamento`, `OutboxStore`, `MessagePublisher`). Cada porta tem adapter em memória (dev e testes) e o adapter real (Postgres, Mercado Pago, SQS, Resend).
- **Mensagens nunca são publicadas direto.** Os casos de uso gravam a resposta no outbox, na mesma transação da escrita de domínio; o `OutboxRelay` publica depois (entrega at-least-once).
- **Erros.** Regra de negócio violada vira uma resposta de falha (`orcamento-falhou`, `cobranca-falhou`, `estorno-falhou`) e a mensagem é consumida. Falha de infraestrutura (banco, Mercado Pago) propaga: a mensagem não é apagada do SQS e, depois do `maxReceiveCount`, o redrive a manda para a DLQ.
- **Contexto da saga.** O `MessageDispatcher` abre um contexto com `sagaId` e `correlationId` que o logger inclui em toda linha.

Envelope de toda mensagem: `{ messageId, type, version, sagaId, correlationId, occurredAt, payload }`.

## Comandos e respostas

Fila de entrada `billing.commands`; respostas em `orchestrator.replies`. O contrato completo (payloads, regras, estados) está em [docs/contrato-mensagens.md](docs/contrato-mensagens.md); os nomes e tipos vivem em `src/contracts/mensagens.ts`. Valores monetários são sempre em centavos.

| Comando (entrada) | Respostas possíveis | Resumo |
| --- | --- | --- |
| `billing.gerar-orcamento` | `orcamento-gerado`, `orcamento-falhou` | cria o orçamento da OS (um ativo por OS) e envia o e-mail de aprovação |
| `billing.cancelar-orcamento` | `orcamento-cancelado`, `orcamento-falhou` | compensação: cancela o orçamento pendente ou aprovado |
| `billing.cobrar` | `cobranca-criada`, `cobranca-falhou` | só orçamento aprovado: cria o pagamento e a cobrança no Mercado Pago |
| `billing.estornar-pagamento` | `pagamento-estornado`, `estorno-falhou` | compensação: estorno total do pagamento pago da OS |

| Evento (saída) | Origem |
| --- | --- |
| `orcamento-aprovado`, `orcamento-recusado` | decisão do cliente pelo link do e-mail (HTTP) |
| `pagamento-confirmado`, `pagamento-recusado` | webhook do Mercado Pago (HTTP) |

Todas as respostas levam o `sagaId` e o `correlationId` do comando que originou o fluxo. Os eventos nascidos por HTTP usam os guardados no orçamento ou no pagamento.

## Integração com o Mercado Pago

Adapter `MercadoPagoGateway` (`fetch` nativo, timeout configurável). Sem `MERCADO_PAGO_ACCESS_TOKEN` entra o `FakeGatewayDePagamento`, em memória.

- **Checkout Pro.** `billing.cobrar` cria uma preferência (`POST /checkout/preferences`) com o `external_reference` igual ao id do `Pagamento` e a `notification_url` do webhook. O cliente paga no link devolvido em `cobranca-criada` (`init_point`, ou `sandbox_init_point` com `MERCADO_PAGO_SANDBOX=true`).
- **Cobrança em duas transações.** (1) cria o `Pagamento` `PENDENTE`, sem link; o índice único parcial garante um pagamento `PENDENTE` ou `PAGO` por orçamento. (2) Chama o Mercado Pago, fora de qualquer transação, com `X-Idempotency-Key` igual ao id do pagamento; depois grava o link e a resposta `cobranca-criada`. Se o Mercado Pago falhar, o erro propaga (retry e DLQ) e o `cobrar` seguinte reaproveita o `PENDENTE` sem link e cria a preferência de novo.
- **Webhook assinado.** `POST /webhooks/mercado-pago` valida `x-signature` (HMAC-SHA256 com `MERCADO_PAGO_WEBHOOK_SECRET` sobre `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`). Inválida ou ausente: 401; em produção sem secret, o webhook é recusado. O corpo não é confiável: o Billing consulta o pagamento na API do Mercado Pago, localiza o `Pagamento` pelo `external_reference` e confere o valor. `approved` confirma; `rejected` e `cancelled` recusam; os demais status são ignorados. Erro na consulta responde 500 e o Mercado Pago reenvia.
- **Aprovação tardia.** Um `approved` sobre um pagamento `RECUSADO` (cliente tentou outro cartão na mesma preferência) vira `PAGO` e publica `pagamento-confirmado`. Sobre um `CANCELADO`, vira `PAGO` sem publicar `pagamento-confirmado`: o Billing enfileira, na mesma transação, o comando `billing.estornar-pagamento` para a própria fila de entrada, com o mesmo `sagaId` e `correlationId`.
- **Estorno idempotente.** `POST /v1/payments/{id}/refunds` com `X-Idempotency-Key: estorno-<pagamentoId>`, então repetir não estorna duas vezes. Falhas de rede, 5xx e 429 são retentadas com backoff exponencial (`ESTORNO_MAX_TENTATIVAS`, `ESTORNO_BACKOFF_MS`). Em 4xx não retentável, o Billing consulta o pagamento antes de desistir: se já está `refunded` ou `charged_back`, trata como estornado (estorno gravado sem `mercadoPagoRefundId`). Esgotadas as tentativas, a exceção sobe e o redrive manda a mensagem para a **DLQ**.

### Mercado Pago (sandbox)

1. Crie uma conta em [mercadopago.com.br/developers](https://www.mercadopago.com.br/developers) e, em **Suas integrações**, uma aplicação (produto Checkout Pro).
2. Em **Credenciais de teste**, copie o *Access Token* de teste para `MERCADO_PAGO_ACCESS_TOKEN` (nunca versione; em produção vai no Secret `billing-secrets`).
3. Em **Webhooks > Configurar notificações** (modo de teste), informe a URL pública `https://<api-gateway>/webhooks/mercado-pago` (localmente, use um túnel como o ngrok), marque o evento **Pagamentos** e copie a *assinatura secreta* para `MERCADO_PAGO_WEBHOOK_SECRET`. Defina também `MERCADO_PAGO_NOTIFICATION_URL` com a mesma URL e `MERCADO_PAGO_SANDBOX=true`.
4. Em **Contas de teste**, crie um usuário **vendedor** (dono da aplicação) e um **comprador**.
5. Validação manual: envie `billing.cobrar` para um orçamento aprovado, abra o `linkPagamento` da resposta `cobranca-criada`, entre com o comprador de teste e pague com um [cartão de teste](https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/additional-content/your-integrations/test/cards) (titular `APRO` aprova, `OTHE` recusa). Acompanhe nos logs a chegada do webhook e, em `orchestrator.replies`, o `pagamento-confirmado` (ou `pagamento-recusado`).

O botão "Simular notificação" do painel envia um `data.id` fictício, que o Mercado Pago não encontra na consulta (o Billing responde 500); use um pagamento real de teste.

## Persistência e outbox

Com `DATABASE_URL` o serviço usa Postgres via Prisma; sem ela, tudo em memória. Com `NODE_ENV=production` a `DATABASE_URL` é obrigatória: o boot falha sem ela.

| Tabela | Conteúdo |
| --- | --- |
| `orcamento`, `orcamento_item` | orçamento da OS e seus itens (imutáveis depois de criados) |
| `pagamento` | cobrança no Mercado Pago; `id` é o `external_reference` |
| `estorno` | estorno total de um pagamento (um por pagamento) |
| `outbox_message` | mensagens a publicar (transactional outbox) |
| `processed_message` | `messageId` já tratados (idempotência do consumidor) |

- **Migrations** em `prisma/migrations` (`npx prisma migrate deploy`; em produção, pelo Job `k8s/jobs/30-migrate-job.yaml`). Dois índices únicos **parciais** existem só nas migrations, porque o Prisma não os modela: `orcamento_os_id_ativo_key` (um orçamento ativo por OS) e `pagamento_orcamento_id_vigente_key` (um pagamento `PENDENTE` ou `PAGO` por orçamento). Não rode `prisma migrate dev` sem conferir que ele não os remove.
- **UnitOfWork.** A escrita de domínio e a gravação no outbox acontecem na mesma `$transaction` interativa do Prisma. Chamadas de rede (Mercado Pago) ficam sempre fora da transação.
- **Transições condicionais.** Mudanças de status do orçamento são compare-and-set no banco (`UPDATE ... WHERE status = <esperado>`): se outro processo mudou o orçamento no meio, quem perde recebe transição inválida. O cancelamento relê o orçamento e tenta de novo (até 2 tentativas) antes de desistir.
- **Outbox.** O `OutboxRelay` drena o outbox em ordem de inserção a cada `OUTBOX_POLL_INTERVAL_MS`, com flush serializado. No Postgres, cada lote é reivindicado com `FOR UPDATE SKIP LOCKED` e um lease (`bloqueado_ate`, 30 s): várias réplicas não publicam a mesma mensagem e, se uma cair, a mensagem volta a ser elegível quando o lease vence.

## Idempotência

A entrega é at-least-once em todos os pontos, então tudo é seguro para repetir:

- **Consumidor.** O `MessageDispatcher` ignora um `messageId` já registrado em `processed_message`.
- **Domínio.** Gerar orçamento repetido para a mesma OS devolve o existente (um ativo por OS, garantido pelo índice único parcial); cobrar repetido devolve o pagamento vigente do orçamento; cancelar e estornar repetidos só respondem de novo.
- **Mercado Pago.** `X-Idempotency-Key` igual ao id do pagamento na cobrança e `estorno-<pagamentoId>` no estorno.
- **Webhook.** O mesmo webhook repetido não grava nem publica de novo (`ja-processado`).
- **Corridas.** Violação dos índices únicos parciais é tratada refazendo a leitura em uma transação nova e devolvendo o vencedor.

## API HTTP, Swagger e Postman

Rotas públicas; a autenticação é do API Gateway, exceto o webhook, que se autentica pela assinatura do Mercado Pago (o gateway deve liberá-lo sem JWT).

| Rota | Descrição |
| --- | --- |
| `GET /orcamentos`, `GET /orcamentos/:id` | consulta de orçamentos (`?osId=` filtra); nunca expõe o token |
| `GET /aprovacao/confirmar?token=&acao=` | página de confirmação do link do e-mail |
| `POST /aprovacao/processar?token=&acao=` | registra a aprovação ou recusa do cliente |
| `POST /webhooks/mercado-pago` | notificação de pagamento do Mercado Pago |
| `GET /health/live`, `GET /health/ready` | liveness e readiness (inclui o driver de mensageria) |

- Swagger UI em `/docs` (JSON em `/docs-json`).
- O documento OpenAPI versionado fica em [docs/openapi.json](docs/openapi.json). Regere com `npm run openapi` (compila, sobe o app em memória e grava o arquivo) sempre que mudar rotas ou DTOs.
- Coleção Postman (v2.1) em [docs/postman/billing.postman_collection.json](docs/postman/billing.postman_collection.json), com as variáveis `baseUrl`, `token`, `orcamentoId`, `osId`, `mpPaymentId` e `webhookSecret`. O webhook precisa do secret do Mercado Pago: o pre-request script calcula `x-request-id` e `x-signature` (HMAC) a partir de `webhookSecret`. Não versione o valor real do secret.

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
| `MESSAGING_QUEUE_<NOME>` | - | URL de cada fila de destino (sqs); o nome lógico vira a env em maiúsculas, com `.` e `-` trocados por `_` |
| `OUTBOX_POLL_INTERVAL_MS` | `1000` | intervalo do relay do outbox |
| `DATABASE_URL` | - | Postgres; sem ela o serviço roda em memória (em produção é obrigatória) |
| `APP_URL` | `http://localhost:3000` | base pública dos links de aprovar e recusar do e-mail |
| `RESEND_API_KEY` | - | habilita o e-mail via Resend; sem ela só loga |
| `EMAIL_FROM` | `Oficina <onboarding@resend.dev>` | remetente do e-mail |
| `MERCADO_PAGO_ACCESS_TOKEN` | - | habilita o Mercado Pago real; sem ele usa o gateway fake |
| `MERCADO_PAGO_WEBHOOK_SECRET` | - | secret da assinatura do webhook (obrigatório em produção) |
| `MERCADO_PAGO_NOTIFICATION_URL` | - | URL pública do webhook enviada ao Mercado Pago em cada cobrança |
| `MERCADO_PAGO_SANDBOX` | `false` | `true` usa o `sandbox_init_point` como link |
| `MERCADO_PAGO_TIMEOUT_MS` | `10000` | timeout das chamadas ao Mercado Pago |
| `ESTORNO_MAX_TENTATIVAS` | `3` | tentativas do estorno no Mercado Pago |
| `ESTORNO_BACKOFF_MS` | `500` | espera antes da 2ª tentativa; dobra a cada nova |
| `AWS_REGION` | - | região do cliente SQS (sqs) |

Segredos (token do Mercado Pago, secret do webhook, chave do Resend, `DATABASE_URL`) nunca entram no repositório: em produção vêm do Secret `billing-secrets` (modelo em `k8s/11-secret.example.yaml`).

## Como rodar

```bash
cp .env.example .env   # opcional; o default já é MESSAGING_DRIVER=memory, sem banco
npm ci
npx prisma generate    # gera o client do Prisma (necessário para build e testes)
npm run start:dev
```

Sem `DATABASE_URL` o serviço sobe com tudo em memória. Com Postgres: defina `DATABASE_URL` e rode `npx prisma migrate deploy`.

- Swagger: `http://localhost:3000/docs`
- Health: `GET /health/live` e `GET /health/ready`
- Docker: `docker compose up --build` (só a API, driver memory, sem banco). Para SQS de verdade, use as filas da AWS.
- Manifestos Kubernetes em `k8s/` (o namespace `tech-challenge` é um placeholder: quem define é a plataforma).

## Como testar

```bash
npx prisma generate
npx eslint "{src,test}/**/*.ts"   # lint (sem --fix)
npm run build
npm run test:cov                  # unitários, threshold global de 80%
npm run test:e2e                  # comandos -> respostas, aprovação por HTTP, webhook assinado (driver memory, sem banco)
```

Em testes, `InMemoryMessageBus.published` guarda tudo o que foi publicado e `OutboxRelay.flush()` drena o outbox na hora, sem esperar o timer. Os repositórios Prisma são testados com o client mockado. Ao mexer no `schema.prisma`, confira que a sequência das migrations reproduz exatamente o schema (`prisma migrate diff`).

## CI/CD e qualidade

- Workflow `.github/workflows/ci.yml`, em todo PR e no push para a `main`, com quatro jobs: **Lint**, **Build**, **Testes** (`npm run test:cov` e `npm run test:e2e`, com a cobertura anexada como artefato) e **Build da imagem Docker**. São os checks obrigatórios da `main` (nomes fixos, não renomeie), com 1 aprovação e merge por squash.
- Análise estática no **SonarCloud** (`sonar-project.properties`, projeto `pedruvaz_tech-challenge-fiap-billing`), com a cobertura lida de `coverage/lcov.info`. O token é um secret do GitHub e não fica no repositório.
- Push da imagem para o ECR e deploy no EKS ficam no workflow reutilizável do template de serviços (KAN-87). O `ci.yml` deste repositório ainda tem os jobs inline: a troca para o workflow reutilizável é feita **depois do merge do PR do template**, que é quando ele passa a existir.
- Qualidade: ESLint com `typescript-eslint` (type-aware) e Prettier, validação com `class-validator`, logs estruturados (pino) sem dados sensíveis (o token de aprovação nunca é registrado).

## Cobertura de testes

Gerada com `npm run test:cov` (Jest, threshold global de 80%):

| Métrica | Cobertura |
| --- | --- |
| Statements | 99,44% |
| Branches | 88,32% |
| Functions | 98,79% |
| Lines | 99,45% |

```text
File       | % Stmts | % Branch | % Funcs | % Lines
All files  |   99.44 |    88.32 |   98.79 |   99.45
```

264 testes unitários em 31 suítes, mais 28 testes e2e (`npm run test:e2e`).

> Espaço para as evidências: cole aqui os prints do **SonarCloud** (Quality Gate, cobertura e issues) e da **execução da CI** (jobs Lint, Build, Testes e Build da imagem Docker passando).
>
> `docs/evidencias/sonarcloud.png` e `docs/evidencias/ci.png` (a pasta ainda não existe; crie ao adicionar os prints).

## Limitações conhecidas

- Aprovação tardia de um pagamento `RECUSADO` quando o orçamento já tem outro pagamento vigente não é confirmada (log de erro): exige conciliação manual.
- A idempotência do dispatcher (`ProcessedMessageStore`) é gravada fora da transação do handler: uma queda entre os dois pode reprocessar a mensagem.
- O orçamento é linear (MVP): um único orçamento por OS, que o cliente aceita ou rejeita; não há adições incrementais.
- Os comandos usam um contrato proposto pelo Billing, ainda pendente de validação no KAN-84 (`src/contracts/mensagens.ts`).
- O estorno é sempre total; não há estorno parcial.
- A DLQ é configurada por redrive na infraestrutura (Terraform, KAN-88); não há reprocessamento automático a partir dela.
- Os repositórios Prisma são testados com o client mockado: não há teste automatizado contra um Postgres real.
- O e-mail de aprovação depende do Resend; sem a chave só é registrado no log, e uma falha no envio não desfaz o orçamento.
