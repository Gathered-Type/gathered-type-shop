-- Staff-confirmed full external payments retain their method/evidence snapshot.
-- Existing payment and stock operations remain authoritative; no records are backfilled.
ALTER TABLE shop.orders ADD COLUMN IF NOT EXISTS external_payment jsonb;
