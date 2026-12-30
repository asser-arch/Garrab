-- Brands on a special deal: never switched off for non-payment (Asser, 30 Dec 2026).
-- Billing still sends invoices and shows them as late; the try-on just stays on.
-- Asser's own Kill / Pause in the admin still work.
ALTER TABLE accounts ADD COLUMN no_cutoff INTEGER NOT NULL DEFAULT 0;

-- Havva and Nadiz were switched off for non-payment; Asser has a special deal with them.
UPDATE accounts SET no_cutoff = 1 WHERE lower(name) LIKE '%havva%' OR lower(name) LIKE '%nadiz%';
INSERT INTO audit_log (id, account_id, actor, action, reason)
  SELECT lower(hex(randomblob(13))), id, 'admin:asser', 'no_cutoff', 'Special deal: never switch off for non-payment'
  FROM accounts WHERE no_cutoff = 1;
