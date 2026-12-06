CREATE TABLE shop.customers (
  id uuid PRIMARY KEY,
  data jsonb NOT NULL,
  match_key text,
  phone_key text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX customers_active_identity ON shop.customers(match_key) WHERE NOT archived AND match_key IS NOT NULL;
ALTER TABLE shop.orders ADD COLUMN customer_id uuid REFERENCES shop.customers(id);
CREATE INDEX orders_customer_history ON shop.orders(customer_id, created_at DESC, id);
