-- First-party visit, event and attribution history has no automatic expiry.
-- NULL also makes the former worker's date-based DELETE match no rows during
-- a rolling upgrade. Preserve the original migration and every history row.
ALTER TABLE shop.analytics_settings
  ALTER COLUMN retention_days DROP NOT NULL,
  ALTER COLUMN retention_days DROP DEFAULT;
UPDATE shop.analytics_settings SET retention_days=NULL,version=version+1;
ALTER TABLE shop.analytics_settings
  ADD CONSTRAINT analytics_retention_indefinite CHECK (retention_days IS NULL);
