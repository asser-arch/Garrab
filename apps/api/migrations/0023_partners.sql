-- Garrab Partners (affiliate) and client referrals (offer brief §2). Additive only.
CREATE TABLE partners (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('partner','client')),
  account_id TEXT,                       -- client referrers: the paying brand
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  instagram TEXT,
  website TEXT,
  what_you_do TEXT,
  brands_worked_with TEXT,
  payout_method TEXT CHECK (payout_method IN ('instapay','vodafone_cash')),
  payout_handle TEXT,
  status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('applied','approved','paused','ended','rejected')),
  agreement_accepted_at TEXT,
  agreement_version TEXT,
  decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX idx_partners_client ON partners(account_id) WHERE account_id IS NOT NULL;
CREATE INDEX idx_partners_email ON partners(email);

CREATE TABLE referral_codes (
  code TEXT PRIMARY KEY,                 -- uppercase A-Z 0-9 -, 4–16 chars
  partner_id TEXT NOT NULL REFERENCES partners(id),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE referrals (
  id TEXT PRIMARY KEY,
  partner_id TEXT NOT NULL REFERENCES partners(id),
  code TEXT NOT NULL,
  account_id TEXT UNIQUE,                -- locked at account creation; changed only by Garrab (reason required)
  partner_lead_id TEXT,
  source TEXT NOT NULL CHECK (source IN ('link','code_typed','admin')),
  status TEXT NOT NULL DEFAULT 'signed_up' CHECK (status IN ('clicked','signed_up','pilot_live','paying','churned','rejected')),
  flag TEXT,                             -- 'self_referral' etc.: no reward until Garrab clears it
  locked_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  first_paid_at TEXT,
  commission_ends_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_referrals_partner ON referrals(partner_id, status);

CREATE TABLE commissions (
  id TEXT PRIMARY KEY,
  partner_id TEXT NOT NULL REFERENCES partners(id),
  referral_id TEXT,
  payment_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('earn','clawback','adjust')),
  base_amount INTEGER NOT NULL DEFAULT 0,
  rate_bps INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL,               -- piastres; negative for a claw-back or a minus adjustment
  status TEXT NOT NULL CHECK (status IN ('pending_hold','payable','paid','cancelled')),
  payable_at TEXT NOT NULL,
  payout_id TEXT,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (payment_id, kind)              -- one commission (and at most one claw-back) per payment
);
CREATE INDEX idx_commissions_partner ON commissions(partner_id, status);

CREATE TABLE payouts (
  id TEXT PRIMARY KEY,
  partner_id TEXT NOT NULL REFERENCES partners(id),
  period TEXT NOT NULL,                  -- YYYY-MM (paid on the 5th)
  total INTEGER NOT NULL,
  method TEXT,
  reference TEXT NOT NULL,
  paid_at TEXT NOT NULL,
  paid_by TEXT NOT NULL
);

CREATE TABLE referral_credits (
  id TEXT PRIMARY KEY,
  partner_id TEXT NOT NULL REFERENCES partners(id),
  account_id TEXT NOT NULL,              -- the referring brand that gets the free month
  referred_account_id TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL,
  reason TEXT NOT NULL,
  applied_invoice_id TEXT,
  forfeited_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_credits_account ON referral_credits(account_id);

CREATE TABLE referral_clicks (
  code TEXT NOT NULL,
  ts TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  path TEXT,
  ua_hash TEXT
);
CREATE INDEX idx_clicks_code ON referral_clicks(code, ts);

CREATE TABLE partner_leads (
  id TEXT PRIMARY KEY,
  partner_id TEXT NOT NULL REFERENCES partners(id),
  brand_name TEXT NOT NULL,
  instagram TEXT,
  contact TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','duplicate','contacted','signed_up','closed')),
  account_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Partner portal sign-in (separate from brand sign-in: a partner never sees a brand portal).
CREATE TABLE partner_signins (
  id TEXT PRIMARY KEY,
  partner_id TEXT NOT NULL REFERENCES partners(id),
  token_hash TEXT NOT NULL UNIQUE,
  code_hash TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE TABLE partner_sessions (
  id TEXT PRIMARY KEY,
  partner_id TEXT NOT NULL REFERENCES partners(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Refunds and reversals (recorded by Garrab; they cancel or claw back commission).
ALTER TABLE payments ADD COLUMN refunded_at TEXT;
ALTER TABLE payments ADD COLUMN refund_reason TEXT;
ALTER TABLE payments ADD COLUMN refunded_by TEXT;
