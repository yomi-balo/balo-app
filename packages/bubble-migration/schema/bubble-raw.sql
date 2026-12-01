-- Raw landing schema for the Bubble extraction (BAL-671). Not product schema: it lives outside
-- the Drizzle stream and is applied by `bootstrap()` against MIGRATION_LANDING_DATABASE_URL only.
-- Idempotent: every statement uses IF NOT EXISTS.

CREATE SCHEMA IF NOT EXISTS bubble_raw;

CREATE TABLE IF NOT EXISTS bubble_raw.runs (
  id            uuid        PRIMARY KEY,
  started_at    timestamptz NOT NULL,
  finished_at   timestamptz NULL,
  status        text        NOT NULL CHECK (status IN ('running', 'complete', 'failed')),
  type_counts   jsonb       NOT NULL DEFAULT '{}',
  snapshot_hash text        NOT NULL
);

CREATE TABLE IF NOT EXISTS bubble_raw.records (
  run_id        uuid        NOT NULL REFERENCES bubble_raw.runs (id) ON DELETE CASCADE,
  bubble_type   text        NOT NULL,
  bubble_id     text        NOT NULL,
  created_date  timestamptz NOT NULL,
  modified_date timestamptz NULL,
  payload       jsonb       NOT NULL,
  extracted_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, bubble_type, bubble_id)
);
