CREATE TABLE shop.email_delivery_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK(id),
  version integer NOT NULL DEFAULT 1,
  active_provider text NOT NULL DEFAULT 'purelymail' CHECK(active_provider IN ('none','purelymail','ses')),
  purelymail_enabled boolean NOT NULL DEFAULT true,
  ses_enabled boolean NOT NULL DEFAULT false,
  CHECK(active_provider <> 'purelymail' OR purelymail_enabled),
  CHECK(active_provider <> 'ses' OR ses_enabled)
);
INSERT INTO shop.email_delivery_settings(id) VALUES(true);
CREATE TABLE shop.email_delivery_health (
  provider text PRIMARY KEY CHECK(provider IN ('purelymail','ses')),
  last_accepted_at timestamptz,
  last_failure_at timestamptz,
  error_code text
);
