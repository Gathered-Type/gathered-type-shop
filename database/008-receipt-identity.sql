-- Nullable for historical orders: their original identity must not be rewritten.
ALTER TABLE shop.orders ADD COLUMN receipt jsonb;
