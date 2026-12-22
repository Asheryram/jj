-- Domain ownership proof, check results, an explicit "price was set" marker and
-- a suspension flag the automatic go-live check respects.
ALTER TABLE "custom_domains"
  ADD COLUMN "verify_token"    TEXT,
  ADD COLUMN "verified_at"     TIMESTAMP(3),
  ADD COLUMN "last_checked_at" TIMESTAMP(3),
  ADD COLUMN "check_note"      TEXT,
  ADD COLUMN "serving_at"      TIMESTAMP(3),
  ADD COLUMN "down_since"      TIMESTAMP(3),
  ADD COLUMN "suspended_at"    TIMESTAMP(3);

ALTER TABLE "domain_pricing" ADD COLUMN "price_set_at" TIMESTAMP(3);

-- Nothing that is already live may stop being live because a new check exists:
-- anything serving today, and every platform subdomain, counts as verified.
UPDATE "custom_domains"
   SET "verified_at" = COALESCE("reviewed_at", "requested_at")
 WHERE "active" = true OR "mode" = 'subdomain';

-- A price already above zero was set on purpose. A 0 stays "never priced" until
-- an admin saves it again.
UPDATE "domain_pricing" SET "price_set_at" = "updated_at" WHERE "price_amount" > 0;
