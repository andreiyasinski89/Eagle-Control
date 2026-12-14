-- PayPal subscriptions: handled webhook events (idempotence) and the payment history. Additive only.
CREATE TABLE "PaypalEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaypalEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PaypalPayment" (
    "saleId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "amount" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaypalPayment_pkey" PRIMARY KEY ("saleId")
);

CREATE INDEX "PaypalPayment_userId_paidAt_idx" ON "PaypalPayment"("userId", "paidAt");
