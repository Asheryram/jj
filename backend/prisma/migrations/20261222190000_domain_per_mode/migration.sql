-- An agent may now hold one subdomain AND one domain of their own. Until now it
-- was one row per agent; it is one row per agent per kind. Nothing existing can
-- violate the new rule, the old one was stricter.
DROP INDEX "custom_domains_user_id_key";
CREATE UNIQUE INDEX "custom_domains_user_id_mode_key" ON "custom_domains"("user_id", "mode");

-- One-off: this row was created through the own-domain path before subdomains
-- had their own kind, though it lives under our root. File it where it belongs
-- so its owner can also hold a domain of their own.
UPDATE "custom_domains"
   SET "mode" = 'subdomain'
 WHERE "domain" = 'sageshop.jkbkdatahub.com' AND "mode" = 'custom';
