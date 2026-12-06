-- Extend existing active unpaid holds from order placement / sponsorship
-- acceptance. Released or expired holds require a fresh stock check; they must
-- never silently take inventory back from another customer.
UPDATE shop.reservations AS r
SET expires_at = GREATEST(
  r.expires_at,
  GREATEST(o.created_at, (o.sponsorship->>'acceptedAt')::timestamptz) + interval '7 days'
)
FROM shop.orders AS o
WHERE r.order_id = o.id
  AND r.state = 'active'
  AND o.state = 'placed'
  AND o.payment IN ('unpaid', 'pending');
