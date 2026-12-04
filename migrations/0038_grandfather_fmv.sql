-- 0038_grandfather_fmv.sql
-- Fair market value on 31-Jan-2018 per instrument, for grandfathering of long-term equity gains
-- (cost = max(actual cost, min(FMV, sale price)) for lots bought on or before that date).
--
--   fmv      price per ONE unit/share as it traded on 31-Jan-2018 (highest price on the exchange that day for
--            listed shares; NAV for equity funds) — in the units of THAT day. Later splits/bonuses are
--            divided out at read time using the user's confirmed corporate actions.
--   status   suggested  proposed by a lookup — NOT used for tax until confirmed
--            confirmed  used by lib/tax.js
--
-- Per user, like corporate_actions. Safe to run multiple times. Have your CA verify the figures.

BEGIN;

CREATE TABLE IF NOT EXISTS grandfather_fmv (
  id         text PRIMARY KEY,
  user_id    text NOT NULL,
  isin       text NOT NULL,
  fmv        numeric NOT NULL CHECK (fmv > 0),
  status     text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('suggested', 'confirmed')),
  source     text NOT NULL DEFAULT 'user',
  note       text,
  created_at timestamptz DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_grandfather_fmv ON grandfather_fmv (user_id, isin);
ALTER TABLE grandfather_fmv ENABLE ROW LEVEL SECURITY;

COMMIT;
