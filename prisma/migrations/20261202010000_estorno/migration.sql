-- CreateTable
CREATE TABLE "estorno" (
    "id" TEXT NOT NULL,
    "pagamento_id" TEXT NOT NULL,
    "valor_centavos" INTEGER NOT NULL,
    "mercado_pago_refund_id" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "estorno_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "estorno_pagamento_id_key" ON "estorno"("pagamento_id");

