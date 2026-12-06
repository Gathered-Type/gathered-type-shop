ALTER TABLE shop.orders ADD COLUMN IF NOT EXISTS sponsorship jsonb;
CREATE INDEX IF NOT EXISTS sponsorship_review_queue ON shop.orders(created_at) WHERE sponsorship->>'status'='pending';
CREATE INDEX IF NOT EXISTS sponsorship_offer_expiry ON shop.orders((sponsorship->>'expiresAt')) WHERE sponsorship->>'status'='offered';
