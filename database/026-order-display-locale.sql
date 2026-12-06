ALTER TABLE shop.orders
  ADD COLUMN IF NOT EXISTS display_locale text
  CHECK (display_locale IS NULL OR char_length(display_locale) BETWEEN 2 AND 64);
