-- 0036_import_templates.sql
-- Remembered column mappings for broker files the built-in header detection doesn't recognise.
--
-- Flow: a tradebook / holdings-statement upload with an unknown layout gets a suggested
-- column mapping (Claude, from the HEADERS and a few masked sample rows only), the user
-- confirms it once, and it is stored here keyed by a fingerprint of the header row.
-- The next file with the same headers is parsed deterministically — no AI call.
--
-- Requires nothing else. Safe to run multiple times.

BEGIN;

CREATE TABLE IF NOT EXISTS import_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     text NOT NULL,
  kind        text NOT NULL,            -- 'tradebook' | 'statement'
  header_hash text NOT NULL,            -- sha1 of the normalised header row (lib/columnMapping.js)
  mapping     jsonb NOT NULL,           -- { canonicalField: "Header as it appears in the file" }
  label       text,                     -- optional broker name the user gave
  created_at  timestamptz DEFAULT now(),
  updated_at  timestamptz DEFAULT now(),
  UNIQUE (user_id, kind, header_hash)
);

ALTER TABLE import_templates ENABLE ROW LEVEL SECURITY;   -- server uses the service key; this blocks direct anon access

CREATE INDEX IF NOT EXISTS idx_import_templates_user ON import_templates(user_id, kind);

COMMIT;
