-- A report can resolve a conflicting code and description for that exact pair.
CREATE TABLE shop.reseller_row_confirmations (
  reseller_id uuid NOT NULL,
  row_key text NOT NULL CHECK (row_key ~ '^[0-9a-f]{64}$'),
  product_id text NOT NULL REFERENCES shop.products(id),
  report_id uuid NOT NULL,
  PRIMARY KEY (reseller_id, row_key),
  FOREIGN KEY (report_id, reseller_id) REFERENCES shop.reseller_sales_reports(id, reseller_id)
);

-- Keep previously recorded evidence and financial history intact. These
-- immutable financial rows only need the new bounds on new writes.
ALTER TABLE shop.reseller_sales_reports
  ADD CONSTRAINT reseller_sales_reports_money_limit CHECK (
    printed_total <= 100000000 AND net_total <= 100000000 AND total <= 100000000
  ) NOT VALID;
ALTER TABLE shop.reseller_payments
  ADD CONSTRAINT reseller_payments_money_limit CHECK (amount <= 100000000) NOT VALID;
ALTER TABLE shop.reseller_adjustments
  ADD CONSTRAINT reseller_adjustments_money_limit CHECK (amount <= 100000000) NOT VALID;
ALTER TABLE shop.reseller_consumption_lines
  ADD CONSTRAINT reseller_consumption_lines_money_limit CHECK (
    printed_unit <= 100000000 AND printed_amount <= 100000000
  ) NOT VALID;

-- A legacy delivery can still be acknowledged. Enforce the bounds when money
-- is written, including direct inserts, without checking unrelated updates.
CREATE FUNCTION shop.enforce_reseller_delivery_money_limit() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.retail_total > 100000000 OR NEW.net_total > 100000000 OR NEW.total > 100000000 THEN
    RAISE EXCEPTION 'Reseller delivery amount exceeds the per-record limit'
      USING ERRCODE = '23514', CONSTRAINT = 'reseller_deliveries_money_limit';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER reseller_deliveries_money_limit
  BEFORE INSERT OR UPDATE OF retail_total, net_total, total ON shop.reseller_deliveries
  FOR EACH ROW EXECUTE FUNCTION shop.enforce_reseller_delivery_money_limit();
