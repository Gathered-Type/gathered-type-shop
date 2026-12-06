CREATE TABLE shop.ghost_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK(id),
  enabled boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  entry_cursor bigint NOT NULL DEFAULT 0,
  last_run timestamptz,
  error text
);
INSERT INTO shop.ghost_settings(id) VALUES(true);
CREATE TABLE shop.ghost_jobs (
  id uuid PRIMARY KEY,
  source_id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('customer','newsletter')),
  data jsonb NOT NULL,
  hash text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','running','done','failed')),
  tries integer NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  error text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(kind,source_id)
);
CREATE TABLE shop.ghost_entries (
  id uuid PRIMARY KEY,
  seq bigint NOT NULL UNIQUE,
  contest text NOT NULL,
  data jsonb NOT NULL,
  customer_id uuid NOT NULL REFERENCES shop.customers(id),
  phone_verified boolean NOT NULL DEFAULT false CHECK(NOT phone_verified),
  rules_url text NOT NULL,
  rules_version integer NOT NULL,
  entered_at timestamptz NOT NULL
);
