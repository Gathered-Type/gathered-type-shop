CREATE TABLE shop.reseller_import_profiles (
  id uuid NOT NULL,
  reseller_id uuid NOT NULL REFERENCES shop.resellers(id),
  version integer NOT NULL CHECK (version > 0),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  header_fingerprint text NOT NULL CHECK (header_fingerprint ~ '^[0-9a-f]{64}$'),
  header_labels jsonb NOT NULL CHECK (jsonb_typeof(header_labels) = 'array'),
  column_roles jsonb NOT NULL CHECK (jsonb_typeof(column_roles) = 'object'),
  skip_rules jsonb NOT NULL CHECK (jsonb_typeof(skip_rules) = 'object'),
  number_format text NOT NULL CHECK (number_format IN ('decimal-dot', 'decimal-comma')),
  source_kind text NOT NULL CHECK (source_kind IN ('spreadsheet', 'image')),
  aliases jsonb NOT NULL CHECK (jsonb_typeof(aliases) = 'array'),
  row_order jsonb NOT NULL CHECK (jsonb_typeof(row_order) = 'array'),
  active boolean NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor text NOT NULL,
  PRIMARY KEY (id, version)
);
CREATE INDEX reseller_import_profiles_reseller ON shop.reseller_import_profiles (reseller_id, id, version DESC);

ALTER TABLE shop.reseller_documents
  DROP CONSTRAINT reseller_documents_content_type_check,
  DROP CONSTRAINT reseller_documents_check4,
  ADD CONSTRAINT reseller_documents_content_types CHECK (content_type IN
    ('image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/csv',
     'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')),
  ADD CONSTRAINT reseller_documents_file_bounds CHECK (
    (content_type = 'application/pdf' AND width IS NULL AND height IS NULL AND size <= 10000000)
    OR (content_type LIKE 'image/%' AND width IS NOT NULL AND height IS NOT NULL
        AND width BETWEEN 1 AND 2400 AND height BETWEEN 1 AND 2400)
    OR (content_type IN ('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        AND kind = 'sales-sheet' AND width IS NULL AND height IS NULL AND size <= 5000000)
  );

ALTER TABLE shop.reseller_code_aliases
  ADD COLUMN kind text NOT NULL DEFAULT 'code',
  DROP CONSTRAINT reseller_code_aliases_pkey,
  DROP CONSTRAINT reseller_code_aliases_normalized_code_check,
  ADD PRIMARY KEY (reseller_id, kind, normalized_code),
  ADD CHECK ((kind = 'code' AND length(normalized_code) BETWEEN 1 AND 120)
    OR (kind = 'description' AND length(normalized_code) BETWEEN 1 AND 1000));
