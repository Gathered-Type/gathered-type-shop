-- Free eBook/audio download signups. Each row is the immutable snapshot a reader
-- submitted, linked to the shared customer directory. It is not an account, a
-- verified phone, or newsletter consent by itself: emails use the confirmed
-- newsletter flow, and phone numbers stay unverified.
CREATE TABLE shop.download_signups (
  id uuid PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES shop.customers(id),
  product_id text NOT NULL,
  resource_id text NOT NULL,
  locale text NOT NULL CHECK(locale IN ('en','km')),
  data jsonb NOT NULL,
  phone_verified boolean NOT NULL DEFAULT false CHECK(NOT phone_verified),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX download_signups_recent ON shop.download_signups(created_at DESC,id);
CREATE INDEX download_signups_customer ON shop.download_signups(customer_id);
