-- Additive only: old cash refunds were USD; do not rewrite their evidence.
ALTER TABLE shop.refunds ADD COLUMN IF NOT EXISTS cash jsonb;
CREATE INDEX IF NOT EXISTS movements_product_history ON shop.movements(product_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS orders_cash_session ON shop.orders((cash->>'sessionId')) WHERE cash IS NOT NULL;
