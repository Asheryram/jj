-- Optional buyer email for order notices. Nothing is backfilled: every column is
-- nullable, and an order with no email simply never gets a notice.
ALTER TABLE "orders"
  ADD COLUMN "buyer_email" TEXT,
  ADD COLUMN "email_received_at" TIMESTAMP(3),
  ADD COLUMN "email_delivered_at" TIMESTAMP(3),
  ADD COLUMN "email_refunded_at" TIMESTAMP(3),
  ADD COLUMN "email_failure" TEXT;
