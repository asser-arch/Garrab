-- Pilots now include up to 10 products (Asser, 3 Dec 2026). The two brands already working with Garrab
-- before this rule, Havva and Nadiz, keep no limit (10000 = no practical limit; the admin shows "No limit").
UPDATE accounts SET max_products = 10000
 WHERE lower(name) LIKE '%havva%' OR lower(name) LIKE '%nadiz%';

-- A note on the admin dashboard saying exactly which brands were kept unlimited, so it can be checked.
INSERT INTO alerts (id, kind, account_id, message)
SELECT lower(hex(randomblob(13))), 'product_limit', id, 'Pilot product limit is now 10. ' || name || ' keeps no limit (set by the update).'
  FROM accounts WHERE max_products = 10000 AND (lower(name) LIKE '%havva%' OR lower(name) LIKE '%nadiz%');
INSERT INTO alerts (id, kind, account_id, message)
SELECT lower(hex(randomblob(13))), 'product_limit', NULL,
       'Pilot product limit is now 10. Brands kept with no limit: ' || COUNT(*) || ' (expected 2: Havva and Nadiz). If one is missing, open it and press "Set product limit" → none.'
  FROM accounts WHERE max_products = 10000;
