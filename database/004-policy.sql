CREATE TABLE IF NOT EXISTS shop.settings(key text PRIMARY KEY,data jsonb NOT NULL);
INSERT INTO shop.settings(key,data) VALUES('cash',coalesce(nullif(current_setting('shop.initial_cash_policy',true),''),'{"rate":4000,"offlineHours":48,"changeCurrency":"USD","tillManagementEnabled":false}')::jsonb) ON CONFLICT DO NOTHING;
ALTER TABLE shop.orders ADD COLUMN IF NOT EXISTS reporting_excluded boolean NOT NULL DEFAULT false;
