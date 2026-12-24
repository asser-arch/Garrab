-- Size advisor: brand size charts (24 Dec 2026). All measurements in cm, all the way round.
-- size_chart_source: 'auto' (read from the shop), 'brand' (set or removed by the brand), 'none' (picture wasn't a chart).
ALTER TABLE products ADD COLUMN size_chart_json TEXT;
ALTER TABLE products ADD COLUMN size_chart_source TEXT;
ALTER TABLE products ADD COLUMN size_chart_image TEXT;   -- the shop's size-chart picture, read in the background
ALTER TABLE accounts ADD COLUMN size_chart_json TEXT;    -- the brand's main chart, for products without their own

-- Reading a size-chart picture is a small AI call: allow kind 'chart'.
CREATE TABLE usage_events_new (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('tryon','room','size','fit_read','test','score','support','spots','chart')),
  provider TEXT NOT NULL,
  ok INTEGER NOT NULL,
  error_code TEXT,
  cost_micro_usd INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO usage_events_new SELECT id, account_id, kind, provider, ok, error_code, cost_micro_usd, created_at FROM usage_events;
DROP TABLE usage_events;
ALTER TABLE usage_events_new RENAME TO usage_events;
CREATE INDEX idx_usage_account_date ON usage_events(account_id, created_at);
CREATE INDEX idx_usage_date ON usage_events(created_at);
