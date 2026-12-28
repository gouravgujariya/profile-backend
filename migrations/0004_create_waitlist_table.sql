-- Migration 0004: people who asked to be first when a plan opens.
-- Additive only: the code that is live before this deploy never reads this table.

CREATE TABLE IF NOT EXISTS waitlist (
  email       TEXT  PRIMARY KEY
                    CHECK (email = lower(email) AND email LIKE '_%@_%._%' AND length(email) <= 254),
  -- Which plans exist is decided in src/routes/waitlist.ts, so they can change without a migration.
  plan        TEXT  NOT NULL CHECK (length(plan) BETWEEN 1 AND 40),
  created_at  TEXT  NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT  NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Counting today's sign-ups for the daily limit.
CREATE INDEX IF NOT EXISTS waitlist_created_at ON waitlist (created_at);
