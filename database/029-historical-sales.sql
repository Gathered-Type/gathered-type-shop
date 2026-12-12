-- Reconciled source facts for reporting only.
CREATE TABLE shop.historical_sales (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source text NOT NULL CHECK (btrim(source) <> ''),
  source_id text NOT NULL CHECK (btrim(source_id) <> ''),
  occurred_on date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('paid', 'bookshare')),
  evidence_ref text NOT NULL CHECK (btrim(evidence_ref) <> ''),
  facts_hash text NOT NULL,
  facts_snapshot jsonb NOT NULL DEFAULT '{}',
  disposition text NOT NULL DEFAULT 'pending' CHECK (disposition IN ('pending', 'missing', 'matched', 'excluded')),
  released boolean NOT NULL DEFAULT false,
  reconciliation_ref text CHECK (btrim(reconciliation_ref) <> ''),
  reconciliation_key text CHECK (btrim(reconciliation_key) <> ''),
  legacy_order_site text,
  legacy_order_id text,
  matched_order_id uuid REFERENCES shop.orders(id),
  matched_book_share_id uuid REFERENCES shop.book_shares(id),
  amount_minor integer CHECK (amount_minor > 0),
  currency text CHECK (currency IN ('USD', 'KHR')),
  channel text CHECK (channel IN ('web', 'pos')),
  locale text CHECK (locale IN ('en', 'km', 'es')),
  handover text CHECK (handover IN ('delivery', 'pickup', 'pos', 'unrecorded')),
  imported_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, source_id),
  CHECK ((amount_minor IS NULL) = (currency IS NULL)),
  CHECK (kind = 'paid' OR amount_minor IS NULL),
  CHECK ((legacy_order_site IS NULL) = (legacy_order_id IS NULL)),
  CHECK ((disposition = 'pending') = (reconciliation_ref IS NULL)),
  CHECK ((disposition = 'matched' AND kind = 'paid') = (matched_order_id IS NOT NULL)),
  CHECK ((disposition = 'matched' AND kind = 'bookshare') = (matched_book_share_id IS NOT NULL)),
  CHECK (NOT released OR (disposition = 'missing' AND reconciliation_key IS NOT NULL))
);

CREATE UNIQUE INDEX historical_sales_reconciled_event
  ON shop.historical_sales (reconciliation_key) WHERE released;
CREATE INDEX historical_sales_report
  ON shop.historical_sales (occurred_on, kind) WHERE released AND disposition = 'missing';

CREATE TABLE shop.historical_sale_lines (
  sale_id bigint NOT NULL REFERENCES shop.historical_sales(id),
  source_line_id text NOT NULL CHECK (btrim(source_line_id) <> ''),
  evidence_ref text NOT NULL CHECK (btrim(evidence_ref) <> ''),
  product_id text REFERENCES shop.products(id) ON DELETE SET NULL,
  title text CHECK (btrim(title) <> ''),
  copies integer CHECK (copies > 0),
  PRIMARY KEY (sale_id, source_line_id)
);

CREATE TABLE shop.historical_sale_reviews (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sale_id bigint NOT NULL REFERENCES shop.historical_sales(id),
  disposition text NOT NULL,
  released boolean NOT NULL,
  reconciliation_ref text NOT NULL,
  reconciliation_key text,
  matched_order_id uuid,
  matched_book_share_id uuid,
  reviewed_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX historical_sales_released_paid_legacy_order
  ON shop.historical_sales (
    COALESCE(legacy_order_site, source),
    COALESCE(legacy_order_id, source_id)
  ) WHERE released AND kind = 'paid';
