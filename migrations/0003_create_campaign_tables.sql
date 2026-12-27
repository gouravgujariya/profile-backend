-- Migration 0003: company research + campaign drafts.
-- Additive only: the code that is live before this deploy never reads these tables.

CREATE TABLE IF NOT EXISTS campaign (
  id            TEXT    PRIMARY KEY CHECK (length(id) = 36),
  company_name  TEXT    NOT NULL CHECK (length(company_name) BETWEEN 1 AND 120),
  website       TEXT    NOT NULL CHECK (website LIKE 'https://%' AND length(website) <= 300),
  -- researched → writing → ready (or failed, which can be retried)
  status        TEXT    NOT NULL DEFAULT 'researched'
                        CHECK (status IN ('researched', 'writing', 'ready', 'failed')),
  research      TEXT    NOT NULL CHECK (json_valid(research)),
  draft         TEXT             CHECK (draft IS NULL OR json_valid(draft)),
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- One row per UTC day and action. The site has no login, so this is what caps
-- how many websites are read and how many paid AI calls are made per day.
CREATE TABLE IF NOT EXISTS campaign_usage (
  day     TEXT    NOT NULL,
  action  TEXT    NOT NULL CHECK (action IN ('research', 'write')),
  calls   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, action)
);
