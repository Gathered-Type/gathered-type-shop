CREATE TABLE shop.analytics_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK(id),
  enabled boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  started_at timestamptz NOT NULL DEFAULT now(),
  retention_days integer NOT NULL DEFAULT 400 CHECK(retention_days BETWEEN 30 AND 730)
);
INSERT INTO shop.analytics_settings(id) VALUES(true);
CREATE TABLE shop.analytics_visits (
  id uuid PRIMARY KEY,
  locale text NOT NULL CHECK(locale IN ('en','km')),
  source text NOT NULL CHECK(source IN ('direct','search','social','referral','internal')),
  device text NOT NULL CHECK(device IN ('mobile','tablet','desktop')),
  started_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE shop.analytics_events (
  id uuid PRIMARY KEY,
  visit_id uuid NOT NULL REFERENCES shop.analytics_visits(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK(kind IN ('page_view','selection_add','checkout_start','download')),
  page text NOT NULL CHECK(page IN ('home','product','category','selection','checkout','content')),
  product_id text REFERENCES shop.products(id),
  resource_id text,
  resource_format text,
  resource_kind text,
  resource_language text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX analytics_events_time ON shop.analytics_events(created_at,kind);
CREATE INDEX analytics_events_visit ON shop.analytics_events(visit_id,created_at);
CREATE INDEX analytics_events_product ON shop.analytics_events(product_id,kind,created_at);
CREATE INDEX analytics_visits_time_locale ON shop.analytics_visits(started_at,locale);
CREATE TABLE shop.analytics_order_links (
  order_id uuid PRIMARY KEY REFERENCES shop.orders(id),
  visit_id uuid NOT NULL REFERENCES shop.analytics_visits(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX analytics_order_links_visit ON shop.analytics_order_links(visit_id);
