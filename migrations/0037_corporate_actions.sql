-- 0037_corporate_actions.sql
-- Splits and bonus issues, so a tradebook's old quantities line up with what the depository holds today.
--
--   kind   SPLIT   face-value split / consolidation: earlier trades are re-expressed (units x factor, price / factor);
--                  cost and holding period are unchanged.
--          BONUS   free shares: a zero-cost lot is created on the ex-date (new holding period for tax).
--   factor = ratio_num / ratio_den   (1:1 bonus = 2/1, 1 share -> 5 shares split = 5/1, 10 -> 1 consolidation = 1/10)
--   status suggested  fetched from a market-data source or inferred — NOT applied until the user confirms it
--          confirmed  applied by the lot engine at read time (lib/corporateActions.js); ledger rows are never rewritten
--          ignored    dismissed suggestion
--
-- Actions are per user (a suggestion is only ever applied to that user's own holdings).
-- Requires nothing else. Safe to run multiple times.

BEGIN;

CREATE TABLE IF NOT EXISTS corporate_actions (
  id         text PRIMARY KEY,
  user_id    text NOT NULL,
  isin       text,                          -- preferred match key
  symbol     text,                          -- fallback match key (cleaned NSE/BSE symbol)
  ex_date    date NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('SPLIT', 'BONUS')),
  ratio_num  numeric NOT NULL CHECK (ratio_num > 0),
  ratio_den  numeric NOT NULL CHECK (ratio_den > 0),
  status     text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('suggested', 'confirmed', 'ignored')),
  source     text NOT NULL DEFAULT 'user',  -- user | yahoo | reconcile
  note       text,
  created_at timestamptz DEFAULT now(),
  CHECK (isin IS NOT NULL OR symbol IS NOT NULL)
);

-- Kind is unknown for a fetched event (a bonus looks like a split to market-data feeds), so a suggestion
-- is stored once per (instrument, date, ratio); the user picks the kind when confirming.
CREATE UNIQUE INDEX IF NOT EXISTS uq_corporate_actions
  ON corporate_actions (user_id, COALESCE(isin, symbol), ex_date, ratio_num, ratio_den);
CREATE INDEX IF NOT EXISTS idx_corporate_actions_user ON corporate_actions (user_id, status);

ALTER TABLE corporate_actions ENABLE ROW LEVEL SECURITY;   -- server uses the service key; this blocks direct anon access

COMMIT;
