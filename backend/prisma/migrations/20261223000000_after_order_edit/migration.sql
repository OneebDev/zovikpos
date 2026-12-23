-- Non-destructive migration for After Order Edit functionality
-- Preserves all existing orders, order items, payments, and records.

-- 1. Extend Order with financial breakdown and optimistic concurrency version
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "originalTotal" DOUBLE PRECISION NOT NULL DEFAULT 0.0;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "additionalTotal" DOUBLE PRECISION NOT NULL DEFAULT 0.0;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "refundedTotal" DOUBLE PRECISION NOT NULL DEFAULT 0.0;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;

-- Backfill originalTotal from total for existing orders
UPDATE "Order"
SET "originalTotal" = "total"
WHERE "originalTotal" = 0 AND "additionalTotal" = 0 AND "refundedTotal" = 0 AND "total" > 0;

-- 2. Create OrderModification table
CREATE TABLE IF NOT EXISTS "OrderModification" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_PAYMENT',
    "paymentMethod" TEXT,
    "paymentStatus" TEXT NOT NULL DEFAULT 'UNPAID',
    "paymentTxId" TEXT,
    "amountDelta" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "note" TEXT,
    "idempotencyKey" TEXT,
    "requestedByUserId" INTEGER,
    "approvedByUserId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "OrderModification_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "OrderModification_paymentTxId_key" ON "OrderModification"("paymentTxId");
CREATE UNIQUE INDEX IF NOT EXISTS "OrderModification_idempotencyKey_key" ON "OrderModification"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "OrderModification_orderId_createdAt_idx" ON "OrderModification"("orderId", "createdAt");
CREATE INDEX IF NOT EXISTS "OrderModification_status_paymentStatus_idx" ON "OrderModification"("status", "paymentStatus");

DO $$ BEGIN
  ALTER TABLE "OrderModification"
    ADD CONSTRAINT "OrderModification_orderId_fkey"
    FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "OrderModification"
    ADD CONSTRAINT "OrderModification_requestedByUserId_fkey"
    FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "OrderModification"
    ADD CONSTRAINT "OrderModification_approvedByUserId_fkey"
    FOREIGN KEY ("approvedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 3. Extend OrderItem with item-level payment, preparation, audit, and modification linkage
ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "isAddedAfterOrder" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "paymentStatus" TEXT NOT NULL DEFAULT 'UNPAID';
ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "prepStatus" TEXT NOT NULL DEFAULT 'PENDING';
ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "kitchenReleasedAt" TIMESTAMP(3);
ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "prepStartedAt" TIMESTAMP(3);
ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "readyAt" TIMESTAMP(3);
ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "servedAt" TIMESTAMP(3);
ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP(3);
ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "inventoryDeductedAt" TIMESTAMP(3);
ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "inventoryRestoredAt" TIMESTAMP(3);
ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "originalOrderItemId" INTEGER;
ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "modificationId" INTEGER;

CREATE INDEX IF NOT EXISTS "OrderItem_orderId_prepStatus_idx" ON "OrderItem"("orderId", "prepStatus");
CREATE INDEX IF NOT EXISTS "OrderItem_modificationId_idx" ON "OrderItem"("modificationId");

DO $$ BEGIN
  ALTER TABLE "OrderItem"
    ADD CONSTRAINT "OrderItem_modificationId_fkey"
    FOREIGN KEY ("modificationId") REFERENCES "OrderModification"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Backfill existing OrderItem statuses from parent Order
UPDATE "OrderItem" oi
SET
  "paymentStatus" = CASE
    WHEN o."paymentStatus" IN ('PAID', 'VERIFIED') OR o."status" IN ('PAID', 'PREPARING', 'READY', 'COMPLETED') THEN 'PAID'
    WHEN o."paymentStatus" = 'REFUNDED' OR o."status" = 'REFUNDED' THEN 'REFUNDED'
    WHEN o."paymentStatus" = 'FAILED' OR o."status" IN ('PAYMENT_FAILED', 'CANCELLED', 'REJECTED') THEN 'FAILED'
    WHEN o."paymentStatus" = 'PENDING_VERIFICATION' OR o."status" = 'PAYMENT_PENDING' THEN 'PENDING_VERIFICATION'
    ELSE 'UNPAID'
  END,
  "prepStatus" = CASE
    WHEN o."status" = 'COMPLETED' THEN 'SERVED'
    WHEN o."status" = 'READY' THEN 'READY'
    WHEN o."status" = 'PREPARING' THEN 'PREPARING'
    WHEN o."status" IN ('CANCELLED', 'REJECTED', 'REFUNDED', 'PAYMENT_FAILED') THEN 'CANCELLED'
    WHEN o."status" = 'PAID' THEN 'PENDING'
    ELSE 'HELD'
  END,
  "addedAt" = o."createdAt",
  "kitchenReleasedAt" = CASE
    WHEN o."status" IN ('PAID', 'PREPARING', 'READY', 'COMPLETED') THEN o."createdAt"
    ELSE NULL
  END,
  "inventoryDeductedAt" = CASE
    WHEN o."status" IN ('PAID', 'PREPARING', 'READY', 'COMPLETED') THEN o."createdAt"
    ELSE NULL
  END
FROM "Order" o
WHERE oi."orderId" = o."id"
  AND oi."modificationId" IS NULL
  AND oi."isAddedAfterOrder" = false
  AND oi."paymentStatus" = 'UNPAID';

-- 4. Create OrderPayment ledger table
CREATE TABLE IF NOT EXISTS "OrderPayment" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER NOT NULL,
    "modificationId" INTEGER,
    "type" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "method" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "txId" TEXT,
    "originalTxId" TEXT,
    "note" TEXT,
    "verifiedByUserId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderPayment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "OrderPayment_txId_key" ON "OrderPayment"("txId");
CREATE INDEX IF NOT EXISTS "OrderPayment_orderId_createdAt_idx" ON "OrderPayment"("orderId", "createdAt");
CREATE INDEX IF NOT EXISTS "OrderPayment_modificationId_idx" ON "OrderPayment"("modificationId");

DO $$ BEGIN
  ALTER TABLE "OrderPayment"
    ADD CONSTRAINT "OrderPayment_orderId_fkey"
    FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "OrderPayment"
    ADD CONSTRAINT "OrderPayment_modificationId_fkey"
    FOREIGN KEY ("modificationId") REFERENCES "OrderModification"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "OrderPayment"
    ADD CONSTRAINT "OrderPayment_verifiedByUserId_fkey"
    FOREIGN KEY ("verifiedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 5. Create ItemCancellationRequest table
CREATE TABLE IF NOT EXISTS "ItemCancellationRequest" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER NOT NULL,
    "orderItemId" INTEGER NOT NULL,
    "modificationId" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "decisionNote" TEXT,
    "refundAmount" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "refundMethod" TEXT,
    "refundStatus" TEXT NOT NULL DEFAULT 'NOT_REQUIRED',
    "restoreInventory" BOOLEAN NOT NULL DEFAULT true,
    "ingredientsConsumed" BOOLEAN NOT NULL DEFAULT false,
    "requestedByUserId" INTEGER,
    "reviewedByUserId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ItemCancellationRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ItemCancellationRequest_orderId_status_idx" ON "ItemCancellationRequest"("orderId", "status");
CREATE INDEX IF NOT EXISTS "ItemCancellationRequest_orderItemId_status_idx" ON "ItemCancellationRequest"("orderItemId", "status");
CREATE INDEX IF NOT EXISTS "ItemCancellationRequest_status_createdAt_idx" ON "ItemCancellationRequest"("status", "createdAt");

DO $$ BEGIN
  ALTER TABLE "ItemCancellationRequest"
    ADD CONSTRAINT "ItemCancellationRequest_orderId_fkey"
    FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "ItemCancellationRequest"
    ADD CONSTRAINT "ItemCancellationRequest_orderItemId_fkey"
    FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "ItemCancellationRequest"
    ADD CONSTRAINT "ItemCancellationRequest_modificationId_fkey"
    FOREIGN KEY ("modificationId") REFERENCES "OrderModification"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "ItemCancellationRequest"
    ADD CONSTRAINT "ItemCancellationRequest_requestedByUserId_fkey"
    FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "ItemCancellationRequest"
    ADD CONSTRAINT "ItemCancellationRequest_reviewedByUserId_fkey"
    FOREIGN KEY ("reviewedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
