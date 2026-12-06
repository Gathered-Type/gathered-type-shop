CREATE TABLE shop.marketing_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK(id),
  enabled boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  capture_from timestamptz NOT NULL DEFAULT now()
);
INSERT INTO shop.marketing_settings(id) VALUES(true);
CREATE TABLE shop.marketing_contacts (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE CHECK(email=lower(btrim(email))),
  status text NOT NULL DEFAULT 'none' CHECK(status IN ('none','pending','subscribed','unsubscribed')),
  historical boolean NOT NULL DEFAULT false,
  languages text[] NOT NULL DEFAULT '{}' CHECK(languages <@ ARRAY['en','km']::text[]),
  requested_languages text[] NOT NULL DEFAULT '{}' CHECK(requested_languages <@ ARRAY['en','km']::text[]),
  version integer NOT NULL DEFAULT 1,
  confirmation_nonce uuid,
  confirmation_expires_at timestamptz,
  confirmation_sent_at timestamptz,
  confirmed_at timestamptz,
  manage_nonce uuid NOT NULL,
  suppression text NOT NULL DEFAULT 'none' CHECK(suppression IN ('none','review','unsubscribed','bounced','manual')),
  mautic_id bigint UNIQUE CHECK(mautic_id>0),
  facts jsonb NOT NULL DEFAULT '{}',
  facts_hash text NOT NULL DEFAULT '',
  synced_hash text NOT NULL DEFAULT '',
  last_synced_at timestamptz,
  evaluated_at timestamptz NOT NULL DEFAULT '1970-01-01',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX marketing_contacts_evaluation ON shop.marketing_contacts(evaluated_at,id);
CREATE TABLE shop.marketing_jobs (
  id uuid PRIMARY KEY,
  contact_id uuid NOT NULL REFERENCES shop.marketing_contacts(id),
  kind text NOT NULL CHECK(kind IN ('sync','confirmation')),
  dedupe text NOT NULL UNIQUE,
  data jsonb NOT NULL DEFAULT '{}',
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','running','done','failed')),
  tries integer NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX marketing_jobs_pending ON shop.marketing_jobs(state,next_at,created_at);
CREATE TABLE shop.marketing_webhook_receipts (
  hash text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE shop.marketing_import_batches (
  hash text PRIMARY KEY,
  summary jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
