-- Consignment is a separate stock and receivables ledger.
CREATE TABLE shop.resellers (
  id uuid PRIMARY KEY,
  name_en text NOT NULL,
  name_km text NOT NULL,
  contact_person text NOT NULL,
  phone text NOT NULL,
  email text NOT NULL,
  address text NOT NULL,
  discount_bps integer NOT NULL CHECK (discount_bps BETWEEN 0 AND 10000),
  tax_mode text NOT NULL CHECK (tax_mode IN ('none', 'included', 'added')),
  reporting_days integer NOT NULL CHECK (reporting_days BETWEEN 1 AND 3660),
  payment_notes text NOT NULL,
  notes text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (length(btrim(name_en)) > 0 OR length(btrim(name_km)) > 0)
);

CREATE TABLE shop.reseller_requests (
  id uuid PRIMARY KEY,
  reseller_id uuid REFERENCES shop.resellers(id),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  result jsonb NOT NULL
);

CREATE SEQUENCE shop.reseller_delivery_ref;
CREATE SEQUENCE shop.reseller_report_ref;
CREATE SEQUENCE shop.reseller_payment_ref;
CREATE SEQUENCE shop.reseller_return_ref;
CREATE SEQUENCE shop.reseller_adjustment_ref;

-- Shared identity enforces reseller ownership in subtype, allocation and evidence FKs.
CREATE TABLE shop.reseller_records (
  id uuid PRIMARY KEY,
  reseller_id uuid NOT NULL REFERENCES shop.resellers(id),
  kind text NOT NULL CHECK (kind IN ('delivery', 'report', 'payment', 'return', 'adjustment')),
  reference text NOT NULL UNIQUE,
  effective_on date NOT NULL,
  notes text NOT NULL,
  actor text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  voided_at timestamptz,
  voided_by text,
  void_reason text,
  UNIQUE (id, reseller_id),
  UNIQUE (id, reseller_id, kind),
  CHECK ((voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL)
      OR (voided_at IS NOT NULL AND voided_by IS NOT NULL AND void_reason IS NOT NULL
          AND length(btrim(void_reason)) > 0))
);
CREATE INDEX reseller_records_history ON shop.reseller_records (reseller_id, effective_on, recorded_at, id);
CREATE INDEX reseller_records_live ON shop.reseller_records (reseller_id, kind, effective_on DESC)
  WHERE voided_at IS NULL;

CREATE TABLE shop.reseller_deliveries (
  id uuid PRIMARY KEY,
  reseller_id uuid NOT NULL,
  record_kind text GENERATED ALWAYS AS ('delivery') STORED,
  kind text NOT NULL CHECK (kind IN ('delivery', 'opening')),
  recipient jsonb NOT NULL CHECK (jsonb_typeof(recipient) = 'object'),
  retail_total bigint NOT NULL CHECK (retail_total BETWEEN 0 AND 100000000000000),
  net_total bigint NOT NULL CHECK (net_total BETWEEN 0 AND retail_total),
  tax_mode text NOT NULL CHECK (tax_mode IN ('none', 'included', 'added')),
  tax_rate_bps integer NOT NULL CHECK (tax_rate_bps BETWEEN 0 AND 10000),
  tax_version text NOT NULL,
  tax bigint NOT NULL CHECK (tax BETWEEN 0 AND net_total AND (tax_mode <> 'none' OR tax = 0)),
  total bigint NOT NULL CHECK (total = net_total + CASE WHEN tax_mode = 'added' THEN tax ELSE 0 END),
  contents_digest text NOT NULL CHECK (contents_digest ~ '^[a-f0-9]{64}$'),
  acknowledged_digest text,
  acknowledged_at timestamptz,
  acknowledged_by text,
  acknowledgement_method text CHECK (acknowledgement_method IN ('drawn', 'photo', 'waived')),
  signer_name text,
  signer_role text,
  waiver_reason text,
  UNIQUE (id, reseller_id),
  FOREIGN KEY (id, reseller_id, record_kind) REFERENCES shop.reseller_records (id, reseller_id, kind),
  CHECK ((acknowledged_at IS NULL AND acknowledged_by IS NULL AND acknowledged_digest IS NULL
          AND acknowledgement_method IS NULL AND signer_name IS NULL AND signer_role IS NULL AND waiver_reason IS NULL)
      OR (acknowledged_at IS NOT NULL AND acknowledged_by IS NOT NULL AND acknowledged_digest IS NOT NULL
          AND acknowledged_digest = contents_digest AND acknowledgement_method IS NOT NULL
          AND signer_name IS NOT NULL AND length(btrim(signer_name)) > 0 AND signer_role IS NOT NULL
          AND ((acknowledgement_method = 'waived' AND waiver_reason IS NOT NULL AND length(btrim(waiver_reason)) > 0)
            OR (acknowledgement_method <> 'waived' AND waiver_reason IS NULL))))
);
CREATE TABLE shop.reseller_delivery_lines (
  id uuid PRIMARY KEY,
  delivery_id uuid NOT NULL,
  reseller_id uuid NOT NULL,
  product_id text NOT NULL REFERENCES shop.products(id),
  sku text NOT NULL,
  title jsonb NOT NULL,
  barcodes jsonb NOT NULL CHECK (jsonb_typeof(barcodes) = 'array'),
  components jsonb NOT NULL CHECK (jsonb_typeof(components) = 'array'),
  line_no integer NOT NULL CHECK (line_no BETWEEN 1 AND 200),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 5000),
  remaining integer NOT NULL CHECK (remaining BETWEEN 0 AND quantity),
  retail_unit integer NOT NULL CHECK (retail_unit BETWEEN 0 AND 100000000),
  discount_bps integer NOT NULL CHECK (discount_bps BETWEEN 0 AND 10000),
  net_unit integer NOT NULL CHECK (net_unit = (retail_unit::bigint * (10000 - discount_bps) + 5000) / 10000),
  UNIQUE (delivery_id, product_id),
  UNIQUE (delivery_id, line_no),
  UNIQUE (id, reseller_id, product_id),
  FOREIGN KEY (delivery_id, reseller_id) REFERENCES shop.reseller_deliveries(id, reseller_id)
);
CREATE INDEX reseller_delivery_lines_fifo ON shop.reseller_delivery_lines (reseller_id, product_id, delivery_id)
  WHERE remaining > 0;
CREATE INDEX reseller_delivery_lines_product ON shop.reseller_delivery_lines (product_id, reseller_id);

CREATE TABLE shop.reseller_sales_reports (
  id uuid PRIMARY KEY,
  reseller_id uuid NOT NULL,
  record_kind text GENERATED ALWAYS AS ('report') STORED,
  period_start date NOT NULL,
  period_end date NOT NULL CHECK (period_end >= period_start),
  statement_number text NOT NULL,
  printed_total bigint CHECK (printed_total BETWEEN 0 AND 200000000000000),
  net_total bigint NOT NULL CHECK (net_total BETWEEN 0 AND 100000000000000),
  tax_mode text NOT NULL CHECK (tax_mode IN ('none', 'included', 'added')),
  tax_rate_bps integer NOT NULL CHECK (tax_rate_bps BETWEEN 0 AND 10000),
  tax_version text NOT NULL,
  tax bigint NOT NULL CHECK (tax BETWEEN 0 AND net_total AND (tax_mode <> 'none' OR tax = 0)),
  total bigint NOT NULL CHECK (total = net_total + CASE WHEN tax_mode = 'added' THEN tax ELSE 0 END),
  UNIQUE (id, reseller_id),
  FOREIGN KEY (id, reseller_id, record_kind) REFERENCES shop.reseller_records (id, reseller_id, kind)
);

CREATE TABLE shop.reseller_payments (
  id uuid PRIMARY KEY,
  reseller_id uuid NOT NULL,
  record_kind text GENERATED ALWAYS AS ('payment') STORED,
  report_id uuid,
  amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 200000000000000),
  method text NOT NULL CHECK (method IN ('bank-deposit', 'bank-transfer', 'cash', 'other')),
  bank_reference text NOT NULL,
  payer text NOT NULL,
  FOREIGN KEY (id, reseller_id, record_kind) REFERENCES shop.reseller_records (id, reseller_id, kind),
  FOREIGN KEY (report_id, reseller_id) REFERENCES shop.reseller_sales_reports (id, reseller_id)
);
CREATE INDEX reseller_payments_report ON shop.reseller_payments (report_id) WHERE report_id IS NOT NULL;

CREATE TABLE shop.reseller_returns (
  id uuid PRIMARY KEY,
  reseller_id uuid NOT NULL,
  record_kind text GENERATED ALWAYS AS ('return') STORED,
  FOREIGN KEY (id, reseller_id, record_kind) REFERENCES shop.reseller_records (id, reseller_id, kind)
);

CREATE TABLE shop.reseller_adjustments (
  id uuid PRIMARY KEY,
  reseller_id uuid NOT NULL,
  record_kind text GENERATED ALWAYS AS ('adjustment') STORED,
  kind text NOT NULL CHECK (kind IN ('write-off', 'charge', 'credit', 'debit')),
  reason text NOT NULL CHECK (length(btrim(reason)) > 0),
  amount bigint NOT NULL CHECK (amount <= 200000000000000) CHECK (
    (kind = 'write-off' AND amount = 0) OR (kind = 'charge' AND amount >= 0)
    OR (kind IN ('credit', 'debit') AND amount > 0)
  ),
  FOREIGN KEY (id, reseller_id, record_kind) REFERENCES shop.reseller_records (id, reseller_id, kind)
);

-- Report, return and copy-adjustment lines share the allocation source identity.
-- Multiple printed rows may describe the same product.
CREATE TABLE shop.reseller_consumption_lines (
  record_id uuid NOT NULL,
  line_no integer NOT NULL CHECK (line_no BETWEEN 1 AND 200),
  reseller_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('report', 'return', 'adjustment')),
  product_id text NOT NULL REFERENCES shop.products(id),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 5000),
  disposition text,
  printed_code text,
  printed_description text,
  printed_unit bigint CHECK (printed_unit BETWEEN 0 AND 200000000000000),
  printed_amount bigint CHECK (printed_amount BETWEEN 0 AND 200000000000000),
  PRIMARY KEY (record_id, line_no),
  UNIQUE (record_id, line_no, reseller_id, product_id),
  FOREIGN KEY (record_id, reseller_id, kind) REFERENCES shop.reseller_records (id, reseller_id, kind),
  CHECK ((kind = 'return' AND disposition IS NOT NULL AND disposition IN ('restock', 'damaged'))
      OR (kind <> 'return' AND disposition IS NULL)),
  CHECK (kind = 'report' OR (printed_code IS NULL AND printed_description IS NULL AND printed_unit IS NULL AND printed_amount IS NULL))
);
CREATE TABLE shop.reseller_allocations (
  record_id uuid NOT NULL,
  line_no integer NOT NULL,
  delivery_line_id uuid NOT NULL,
  reseller_id uuid NOT NULL,
  product_id text NOT NULL,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 5000),
  PRIMARY KEY (record_id, line_no, delivery_line_id),
  FOREIGN KEY (record_id, line_no, reseller_id, product_id)
    REFERENCES shop.reseller_consumption_lines (record_id, line_no, reseller_id, product_id),
  FOREIGN KEY (delivery_line_id, reseller_id, product_id)
    REFERENCES shop.reseller_delivery_lines (id, reseller_id, product_id)
);
CREATE INDEX reseller_allocations_delivery ON shop.reseller_allocations (delivery_line_id);

CREATE TABLE shop.reseller_documents (
  id uuid PRIMARY KEY,
  reseller_id uuid REFERENCES shop.resellers(id),
  record_id uuid,
  kind text NOT NULL CHECK (kind IN ('signature', 'signed-note', 'sales-sheet', 'payment-slip', 'other')),
  filename text NOT NULL CHECK (length(btrim(filename)) BETWEEN 1 AND 255),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  content bytea NOT NULL,
  size integer NOT NULL CHECK (size BETWEEN 1 AND 12000000 AND size = octet_length(content)),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  width integer,
  height integer,
  uploader text NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  reading jsonb,
  removed_at timestamptz,
  removed_by text,
  removal_reason text,
  FOREIGN KEY (record_id, reseller_id) REFERENCES shop.reseller_records (id, reseller_id),
  CHECK (record_id IS NULL OR reseller_id IS NOT NULL),
  CHECK (kind <> 'signature' OR content_type = 'image/png'),
  CHECK (kind <> 'signed-note' OR content_type <> 'application/pdf'),
  CHECK ((content_type = 'application/pdf' AND width IS NULL AND height IS NULL AND size <= 10000000)
      OR (content_type <> 'application/pdf' AND width IS NOT NULL AND height IS NOT NULL
          AND width BETWEEN 1 AND 2400 AND height BETWEEN 1 AND 2400)),
  CHECK ((removed_at IS NULL AND removed_by IS NULL AND removal_reason IS NULL)
      OR (removed_at IS NOT NULL AND removed_by IS NOT NULL AND removal_reason IS NOT NULL
          AND length(btrim(removal_reason)) > 0))
);
CREATE INDEX reseller_documents_record ON shop.reseller_documents (record_id, uploaded_at, id);
CREATE INDEX reseller_documents_reseller ON shop.reseller_documents (reseller_id, uploaded_at, id);

CREATE TABLE shop.reseller_code_aliases (
  reseller_id uuid NOT NULL REFERENCES shop.resellers(id),
  normalized_code text NOT NULL CHECK (length(normalized_code) BETWEEN 1 AND 120),
  product_id text NOT NULL REFERENCES shop.products(id),
  actor text NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (reseller_id, normalized_code)
);

INSERT INTO shop.settings(key, data) VALUES ('resellers', '{"version":1,"readDocuments":false}');
