-- Migration 0001: core profile tables.
-- Migrations are append-only: never edit a migration that has been applied to
-- any environment. Add a new numbered file instead.

CREATE TABLE IF NOT EXISTS profile (
  -- Single-row table: the site shows exactly one profile.
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  full_name   TEXT    NOT NULL CHECK (length(full_name) BETWEEN 1 AND 120),
  headline    TEXT    NOT NULL CHECK (length(headline) BETWEEN 1 AND 200),
  bio         TEXT    NOT NULL CHECK (length(bio) BETWEEN 1 AND 4000),
  location    TEXT             CHECK (location IS NULL OR length(location) <= 120),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS profile_link (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  label       TEXT    NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  -- Only https links are allowed; enforced here and validated again in code.
  url         TEXT    NOT NULL CHECK (url LIKE 'https://%' AND length(url) <= 500),
  sort_order  INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_profile_link_sort_order ON profile_link (sort_order);
