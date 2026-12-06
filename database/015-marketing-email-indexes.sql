CREATE INDEX orders_marketing_email ON shop.orders(lower(btrim(customer->>'email')),created_at)
  WHERE COALESCE(customer->>'email','')<>'';
CREATE INDEX customers_marketing_email ON shop.customers(lower(btrim(data->>'email')),updated_at)
  WHERE NOT archived;
