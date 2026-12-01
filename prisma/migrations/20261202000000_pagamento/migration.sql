-- CreateEnum
CREATE TYPE "PagamentoStatus" AS ENUM ('PENDENTE', 'PAGO', 'RECUSADO', 'CANCELADO', 'ESTORNADO');

-- CreateTable
CREATE TABLE "pagamento" (
    "id" TEXT NOT NULL,
    "os_id" TEXT NOT NULL,
    "orcamento_id" TEXT NOT NULL,
    "valor_centavos" INTEGER NOT NULL,
    "status" "PagamentoStatus" NOT NULL,
    "link_pagamento" TEXT NOT NULL,
    "mercado_pago_payment_id" TEXT,
    "saga_id" TEXT NOT NULL,
    "correlation_id" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pagamento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pagamento_mercado_pago_payment_id_key" ON "pagamento"("mercado_pago_payment_id");

-- CreateIndex
CREATE INDEX "pagamento_os_id_idx" ON "pagamento"("os_id");

-- CreateIndex
CREATE INDEX "pagamento_orcamento_id_idx" ON "pagamento"("orcamento_id");

