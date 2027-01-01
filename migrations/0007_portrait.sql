-- The Senior type is now called Portrait. Its price, delivery time and place in the list stay the same.
INSERT INTO shoot_types (name, price_cents, sort, delivery_weeks)
SELECT 'Portrait', price_cents, sort, delivery_weeks FROM shoot_types WHERE name = 'Senior';
-- Only the type changes. Shoot names that say senior are left alone.
UPDATE shoots SET type = 'Portrait', version = version + 1 WHERE type = 'Senior';
DELETE FROM shoot_types WHERE name = 'Senior';
