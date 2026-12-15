-- Ramadan-Ready Founding Offer (Asser, 15 Dec 2026). Additive only.
-- Account created in the window → founding reserved (pricing_lock). Seat #N given at "pilot live" while seats < cap.
CREATE TABLE offers (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  seat_cap INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  terms_json TEXT NOT NULL,           -- FoundingTerms (packages/shared/src/pricing.ts)
  copy_json TEXT NOT NULL DEFAULT '{}', -- banner and pricing words, EN and AR (editable in admin)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
ALTER TABLE accounts ADD COLUMN pricing_lock TEXT;
ALTER TABLE accounts ADD COLUMN founding_seat_number INTEGER;
ALTER TABLE accounts ADD COLUMN offer_id TEXT;
ALTER TABLE accounts ADD COLUMN founding_lost_at TEXT;
CREATE INDEX idx_accounts_offer ON accounts(offer_id, founding_seat_number);

-- Until 31 Jan 2027 23:59 Cairo (UTC+2 in winter).
INSERT INTO offers (id, code, name, starts_at, ends_at, seat_cap, terms_json, copy_json) VALUES (
  'OFFER_FOUNDING_2027', 'founding_2027', 'Ramadan-Ready Founding Offer',
  '2026-12-14T22:00:00.000Z', '2027-01-31T21:59:59.999Z', 30,
  '{"introMonths":3,"intro":{"starter":350000,"growth":600000},"lifetimeDiscountBp":1000}',
  '{"banner_en":"Ramadan-Ready: free setup and founding prices for the first 30 brands, until 31 Jan.","banner_ar":"عرض جاهز لرمضان: التركيب ببلاش وأسعار المؤسسين لأول ٣٠ براند، لحد ٣١ يناير."}'
);

-- Asser (15 Dec): current pilots that haven't paid yet (Cloud, Yaranasa) get the offer too.
UPDATE accounts SET pricing_lock = 'founding_2027', offer_id = 'OFFER_FOUNDING_2027', setup_fee_due = 0
 WHERE paid_through IS NULL AND monthly_price IS NULL AND status NOT IN ('archived','cancelled')
   AND (lower(name) LIKE '%cloud%' OR lower(name) LIKE '%yaranasa%');
-- Seats for those already live, in the order they went live.
UPDATE accounts SET founding_seat_number = (
  SELECT COUNT(*) FROM accounts b WHERE b.offer_id = 'OFFER_FOUNDING_2027' AND b.pilot_started_at IS NOT NULL
    AND (b.pilot_started_at < accounts.pilot_started_at OR (b.pilot_started_at = accounts.pilot_started_at AND b.id <= accounts.id)))
 WHERE offer_id = 'OFFER_FOUNDING_2027' AND pilot_started_at IS NOT NULL;
INSERT INTO alerts (id, kind, account_id, message)
SELECT 'founding_seed_' || id, 'needs_review', id, name || ' was given the founding offer (seat ' || COALESCE(founding_seat_number, 'reserved') || '). Check it is the right brand.'
  FROM accounts WHERE offer_id = 'OFFER_FOUNDING_2027';
