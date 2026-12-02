-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "OrcamentoStatus" AS ENUM ('PENDENTE_APROVACAO', 'APROVADO', 'RECUSADO', 'CANCELADO');

-- CreateEnum
CREATE TYPE "ItemTipo" AS ENUM ('SERVICO', 'PECA');

-- CreateTable
CREATE TABLE "orcamento" (
    "id" TEXT NOT NULL,
    "os_id" TEXT NOT NULL,
    "cliente_nome" TEXT NOT NULL,
    "cliente_email" TEXT NOT NULL,
    "status" "OrcamentoStatus" NOT NULL,
    "valor_total_centavos" INTEGER NOT NULL,
    "motivo_recusa" TEXT,
    "token_aprovacao" TEXT NOT NULL,
    "token_expira_em" TIMESTAMP(3) NOT NULL,
    "saga_id" TEXT NOT NULL,
    "correlation_id" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "orcamento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orcamento_item" (
    "id" TEXT NOT NULL,
    "orcamento_id" TEXT NOT NULL,
    "posicao" INTEGER NOT NULL,
    "tipo" "ItemTipo" NOT NULL,
    "referencia_id" TEXT NOT NULL,
    "descricao" TEXT NOT NULL,
    "quantidade" INTEGER NOT NULL,
    "preco_unitario_centavos" INTEGER NOT NULL,

    CONSTRAINT "orcamento_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_message" (
    "id" SERIAL NOT NULL,
    "message_id" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "envelope" JSONB NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publicado_em" TIMESTAMP(3),
    "bloqueado_ate" TIMESTAMP(3),

    CONSTRAINT "outbox_message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processed_message" (
    "message_id" TEXT NOT NULL,
    "processado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_message_pkey" PRIMARY KEY ("message_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "orcamento_token_aprovacao_key" ON "orcamento"("token_aprovacao");

-- CreateIndex
CREATE INDEX "orcamento_os_id_idx" ON "orcamento"("os_id");

-- Índice único parcial (não modelável no schema.prisma): um orçamento ativo por OS.
CREATE UNIQUE INDEX "orcamento_os_id_ativo_key" ON "orcamento"("os_id") WHERE "status" IN ('PENDENTE_APROVACAO','APROVADO');

-- CreateIndex
CREATE INDEX "orcamento_item_orcamento_id_idx" ON "orcamento_item"("orcamento_id");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_message_message_id_key" ON "outbox_message"("message_id");

-- CreateIndex
CREATE INDEX "outbox_message_publicado_em_id_idx" ON "outbox_message"("publicado_em", "id");

-- AddForeignKey
ALTER TABLE "orcamento_item" ADD CONSTRAINT "orcamento_item_orcamento_id_fkey" FOREIGN KEY ("orcamento_id") REFERENCES "orcamento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

