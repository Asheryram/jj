-- Domain payments are made by the agent, never taken from a balance on a
-- schedule. This tracks which "renewal coming up" reminder has been sent.
ALTER TABLE "custom_domains" ADD COLUMN "reminder_stage" INTEGER NOT NULL DEFAULT 0;
