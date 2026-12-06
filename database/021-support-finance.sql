-- Financial support is separate from revenue, refunds and stock movements.
ALTER TABLE shop.orders ADD COLUMN support_basis jsonb;
ALTER TABLE shop.book_share_lines ADD COLUMN regular_unit integer CHECK (regular_unit >= 0);
CREATE TABLE shop.support_entries (
 id uuid PRIMARY KEY,
 dedupe text NOT NULL UNIQUE,
 source_type text NOT NULL CHECK (source_type IN ('order','book-share')),
 source_id uuid NOT NULL,
 product_id text NOT NULL,
 effective_on date NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now(),
 category text NOT NULL CHECK (category IN ('sponsorship','coupon','pos-discount','price-reduction','book-share')),
 quantity integer NOT NULL,
 amount bigint,
 currency text NOT NULL DEFAULT 'USD' CHECK (currency='USD'),
 details jsonb NOT NULL
);
CREATE INDEX support_entries_period ON shop.support_entries(effective_on, recorded_at);
CREATE INDEX support_entries_source ON shop.support_entries(source_type, source_id);
CREATE TABLE shop.support_reports (
 id uuid PRIMARY KEY,
 request_key uuid NOT NULL UNIQUE,
 month text NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 revision integer NOT NULL CHECK (revision > 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 actor text NOT NULL,
 recipient text,
 sent_at timestamptz,
 snapshot jsonb NOT NULL,
 UNIQUE(month, revision)
);
INSERT INTO shop.settings(key,data) VALUES ('support-finance',jsonb_build_object(
 'version',1,'enabled',false,'recipient','',
 'nextMonth',to_char(now() AT TIME ZONE coalesce(nullif(current_setting('shop.business_time_zone',true),''),'UTC'),'YYYY-MM')));

-- Recover only contemporaneous evidence. Never value old handovers at today's prices.
WITH evidence AS (
 SELECT o.id,o.reference,o.customer,o.quote,o.sponsorship,o.created_at,l,
 coalesce((r->>'unit')::bigint,(p->>'price')::bigint,(l->>'unit')::bigint) AS regular_unit,
 CASE WHEN nullif(raw->'meta'->>'_line_subtotal','') IS NOT NULL THEN greatest(0,
 round((coalesce(nullif(raw->'meta'->>'_line_subtotal','')::numeric,0)+coalesce(nullif(raw->'meta'->>'_line_subtotal_tax','')::numeric,0)
       -coalesce(nullif(raw->'meta'->>'_line_total','')::numeric,0)-coalesce(nullif(raw->'meta'->>'_line_tax','')::numeric,0))*100))::bigint
 ELSE coalesce((l->>'discount')::bigint,0) END AS coupon_discount
 FROM shop.orders o CROSS JOIN LATERAL jsonb_array_elements(o.quote->'lines') WITH ORDINALITY AS line(l,n)
 LEFT JOIN LATERAL (SELECT x AS r FROM jsonb_array_elements(o.sponsorship->'regularQuote'->'lines') x WHERE x->>'productId'=l->>'productId' LIMIT 1) regular ON true
 LEFT JOIN LATERAL (SELECT x AS p FROM shop.sync_events e JOIN shop.catalogs c ON c.id=(e.payload->>'catalogId')::uuid
   CROSS JOIN LATERAL jsonb_array_elements(c.products) x WHERE e.result->>'orderId'=o.id::text AND x->>'id'=l->>'productId' LIMIT 1) original ON true
 LEFT JOIN LATERAL (SELECT x AS raw FROM jsonb_array_elements(
   CASE WHEN o.legacy->>'encoding'='base64-json' THEN regexp_replace(convert_from(decode(o.legacy->>'data','base64'),'UTF8'), '(?<!\\)((?:\\\\)*)\\u0000', '\1\\ufffd', 'g')::jsonb->'lines' ELSE '[]'::jsonb END
 ) x WHERE x->>'type'='line_item' OFFSET line.n-1 LIMIT 1) legacy_line ON true
 WHERE o.payment IN ('confirmed','partially-refunded','refunded') AND NOT o.reporting_excluded
   AND NOT (o.state='cancelled' AND EXISTS (SELECT 1 FROM shop.reservations reservation WHERE reservation.order_id=o.id AND reservation.state<>'consumed'))
), valued AS (
 SELECT *,greatest(0,regular_unit-(l->>'unit')::bigint)*(l->>'quantity')::bigint+coupon_discount AS support_amount
 FROM evidence
)
INSERT INTO shop.support_entries(id,dedupe,source_type,source_id,product_id,effective_on,category,quantity,amount,details)
SELECT gen_random_uuid(),'order:'||id||':'||(l->>'productId'),'order',id,l->>'productId',
 (created_at AT TIME ZONE coalesce(nullif(current_setting('shop.business_time_zone',true),''),'UTC'))::date,
 CASE WHEN sponsorship IS NOT NULL THEN 'sponsorship' WHEN quote->>'coupon' LIKE 'POS:%' THEN 'pos-discount'
 WHEN coalesce(quote->>'coupon','')<>'' OR bool_or(coupon_discount>0) THEN 'coupon' ELSE 'price-reduction' END,
 sum((l->>'quantity')::integer),CASE WHEN quote->>'currency'='USD' THEN sum(support_amount) ELSE NULL END,
 (jsonb_agg(jsonb_build_object('reference',reference,'name',customer->>'name','organization',customer->>'organization',
 'phone',customer->>'phone','email',customer->>'email','sku',l->>'sku','title',l->>'title',
 'regularUnit',regular_unit,'chargedUnit',(l->>'unit')::integer,
 'reason',coalesce((SELECT x->>'reason' FROM jsonb_array_elements(sponsorship->'lines') x WHERE x->>'productId'=l->>'productId'),nullif(quote->>'coupon',''),'Historical discount'),
 'historical',true,'valuation','Historical order date; original payment date unavailable. Legacy reductions without a saved regular price cannot be reconstructed. Currency: '||coalesce(quote->>'currency','unknown'))
 ORDER BY l->>'sku')->0) || CASE WHEN count(*)>1 THEN jsonb_build_object('regularUnit',NULL,'chargedUnit',NULL,'valuation','Historical order date; original payment date unavailable. Multiple source lines combined; see the original order for unit prices.') ELSE '{}'::jsonb END
FROM valued
GROUP BY id,created_at,l->>'productId',sponsorship,quote HAVING sum(support_amount)>0;
-- Existing returns correct the known support without equating refunds with returns.
INSERT INTO shop.support_entries(id,dedupe,source_type,source_id,product_id,effective_on,category,quantity,amount,details)
SELECT gen_random_uuid(),'historical-return:'||e.id,e.source_type,e.source_id,e.product_id,
 (o.created_at AT TIME ZONE coalesce(nullif(current_setting('shop.business_time_zone',true),''),'UTC'))::date,e.category,-(o.returned->>e.product_id)::integer,
 -(e.amount*(o.returned->>e.product_id)::bigint/e.quantity),e.details||'{"adjustment":"Historical returned books; original return date unavailable"}'::jsonb
FROM shop.support_entries e JOIN shop.orders o ON o.id=e.source_id
WHERE e.source_type='order' AND coalesce((o.returned->>e.product_id)::integer,0)>0;
INSERT INTO shop.support_entries(id,dedupe,source_type,source_id,product_id,effective_on,category,quantity,amount,details)
SELECT gen_random_uuid(),'book-share:'||s.id||':'||l.product_id,'book-share',s.id,l.product_id,s.given_on,'book-share',l.quantity,NULL,
 jsonb_build_object('reference',s.reference,'organization',s.recipient,'sku',l.sku,'title',coalesce(l.title->>'en',l.title->>'km',l.sku),'reason',s.notes,'valuation','Historical Book Share value unavailable')
FROM shop.book_shares s JOIN shop.book_share_lines l ON l.share_id=s.id;
INSERT INTO shop.support_entries(id,dedupe,source_type,source_id,product_id,effective_on,category,quantity,amount,details)
SELECT gen_random_uuid(),'book-share-reversal:'||s.id||':'||e.product_id,e.source_type,e.source_id,e.product_id,
 (s.reversed_at AT TIME ZONE coalesce(nullif(current_setting('shop.business_time_zone',true),''),'UTC'))::date,e.category,-e.quantity,NULL,e.details||jsonb_build_object('adjustment',s.reversal_reason)
FROM shop.support_entries e JOIN shop.book_shares s ON s.id=e.source_id WHERE s.reversed_at IS NOT NULL;
