ALTER TABLE shop.attempts ADD COLUMN merchant_id text;
ALTER TABLE shop.attempts ADD COLUMN request jsonb;
ALTER TABLE shop.attempts ADD COLUMN next_check_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX pending_payment_checks ON shop.attempts(next_check_at) WHERE state='pending';
CREATE TABLE shop.payment_callbacks (
 digest text PRIMARY KEY,
 attempt_id text NOT NULL REFERENCES shop.attempts(id),
 payload jsonb NOT NULL,
 received_at timestamptz NOT NULL DEFAULT now()
);
