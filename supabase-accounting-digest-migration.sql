-- Track which parking_changes rows have been included in the daily Accounting digest email.
-- Run in Supabase SQL Editor BEFORE deploying the cron to production so historical rows are not emailed.

ALTER TABLE parking_changes
  ADD COLUMN IF NOT EXISTS accounting_emailed_at TIMESTAMPTZ;

-- Mark all existing rows as already emailed so the first morning digest only covers new changes going forward
UPDATE parking_changes
SET accounting_emailed_at = NOW()
WHERE accounting_emailed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_parking_changes_accounting_emailed
  ON parking_changes(accounting_emailed_at)
  WHERE accounting_emailed_at IS NULL;
