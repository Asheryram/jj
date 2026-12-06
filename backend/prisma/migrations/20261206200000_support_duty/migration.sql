-- Who is on support duty, and who was handed a report last, so reports take turns.
-- Two new columns on users; no existing row changes (everyone starts off duty).
ALTER TABLE "users" ADD COLUMN "support_on_duty" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN "support_last_assigned_at" TIMESTAMP(3);
