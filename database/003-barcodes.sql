CREATE TABLE IF NOT EXISTS shop.barcodes(code text PRIMARY KEY,product_id text NOT NULL REFERENCES shop.products(id));
