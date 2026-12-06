ALTER TABLE shop.orders ADD COLUMN IF NOT EXISTS refunded_tax integer NOT NULL DEFAULT 0;
ALTER TABLE shop.refunds ADD COLUMN IF NOT EXISTS tax integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS shop.returns(id uuid PRIMARY KEY,order_id uuid NOT NULL REFERENCES shop.orders(id),product_id text NOT NULL,quantity integer NOT NULL,restock boolean NOT NULL,reason text NOT NULL,actor text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
