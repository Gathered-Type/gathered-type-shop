-- Additive backup settings and run history. No existing table is changed.
-- The single settings row is created here so the app can run before an
-- administrator opens the page. Credentials are not stored.

CREATE TABLE shop.database_backup_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  frequency text NOT NULL DEFAULT 'monthly' CHECK (frequency IN ('off', 'daily', 'weekly', 'monthly')),
  retention integer NOT NULL DEFAULT 12 CHECK (retention BETWEEN 1 AND 365),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO shop.database_backup_settings (id) VALUES (true);

CREATE TABLE shop.database_backup_runs (
  id uuid PRIMARY KEY,
  state text NOT NULL CHECK (state IN ('running', 'succeeded', 'failed')),
  trigger text NOT NULL CHECK (trigger IN ('schedule', 'manual')),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  bytes bigint CHECK (bytes IS NULL OR bytes >= 0),
  object_key text,
  error text,
  warning text
);

CREATE INDEX database_backup_runs_started_at
  ON shop.database_backup_runs (started_at DESC);
