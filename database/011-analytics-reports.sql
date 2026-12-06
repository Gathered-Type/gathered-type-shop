CREATE INDEX orders_analytics_period ON shop.orders(created_at,locale,channel)
  WHERE payment IN ('confirmed','partially-refunded','refunded') AND NOT reporting_excluded;
CREATE INDEX orders_analytics_first_buyer ON shop.orders(customer_id,created_at)
  WHERE customer_id IS NOT NULL AND payment IN ('confirmed','partially-refunded','refunded') AND NOT reporting_excluded;
