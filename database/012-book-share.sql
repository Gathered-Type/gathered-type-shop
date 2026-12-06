-- Book Share is an inventory distribution, separate from orders and discounts.
CREATE TABLE shop.book_shares (
 id uuid PRIMARY KEY,
 request_hash text NOT NULL,
 fund text NOT NULL DEFAULT 'book-share' CHECK (fund = 'book-share'),
 given_on date NOT NULL,
 recipient text NOT NULL CHECK (length(btrim(recipient)) BETWEEN 1 AND 300),
 reference text NOT NULL DEFAULT '',
 notes text NOT NULL DEFAULT '',
 actor text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 reversed_at timestamptz,
 reversed_by text,
 reversal_reason text,
 CHECK ((reversed_at IS NULL AND reversed_by IS NULL AND reversal_reason IS NULL)
     OR (reversed_at IS NOT NULL AND reversed_by IS NOT NULL AND length(btrim(reversal_reason)) > 0))
);
CREATE TABLE shop.book_share_lines (
 share_id uuid NOT NULL REFERENCES shop.book_shares(id),
 product_id text NOT NULL REFERENCES shop.products(id),
 sku text NOT NULL,
 title jsonb NOT NULL,
 quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 1000),
 PRIMARY KEY (share_id, product_id)
);
CREATE INDEX book_shares_report ON shop.book_shares (given_on DESC, created_at DESC, id DESC);
CREATE INDEX book_shares_actor ON shop.book_shares (actor, given_on DESC);
CREATE INDEX book_share_lines_product ON shop.book_share_lines (product_id, share_id);
