-- A role for the people who answer customer reports. Adding an enum value only;
-- no existing row changes. Kept alone in its migration: a new enum value cannot be
-- used in the same transaction that adds it.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'support';
