-- Access to the app per account: trial, free access (the platform owner's invitees or given by hand), paid period, grace, bonus months.
-- Additive only: nothing existing is changed.
CREATE TABLE "AccountAccess" (
    "userId" TEXT NOT NULL,
    "trialEndsAt" TIMESTAMP(3),
    "freeKind" TEXT,
    "freeUntil" TIMESTAMP(3),
    "freeNote" TEXT,
    "freeAt" TIMESTAMP(3),
    "paypalSubscriptionId" TEXT,
    "paypalStatus" TEXT,
    "paidUntil" TIMESTAMP(3),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "graceUntil" TIMESTAMP(3),
    "bonusUntil" TIMESTAMP(3),
    "lastEventAt" TIMESTAMP(3),
    "remindedStages" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountAccess_pkey" PRIMARY KEY ("userId")
);

CREATE UNIQUE INDEX "AccountAccess_paypalSubscriptionId_key" ON "AccountAccess"("paypalSubscriptionId");

ALTER TABLE "AccountAccess" ADD CONSTRAINT "AccountAccess_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
