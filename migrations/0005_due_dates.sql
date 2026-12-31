-- When a shoot's photos are due to the client. Blank on older shoots that never had one.
ALTER TABLE shoots ADD COLUMN due_date TEXT NOT NULL DEFAULT '';
-- How long delivery usually takes for each type. Editable in Settings.
ALTER TABLE shoot_types ADD COLUMN delivery_weeks INTEGER NOT NULL DEFAULT 3 CHECK (delivery_weeks BETWEEN 1 AND 104);
UPDATE shoot_types SET delivery_weeks = CASE name WHEN 'Mini' THEN 2 WHEN 'Wedding' THEN 8 ELSE 3 END;
-- Shoots not delivered yet get their type's usual date.
UPDATE shoots SET due_date = date(date, '+' || (SELECT delivery_weeks * 7 FROM shoot_types t WHERE t.name = shoots.type) || ' days'), version = version + 1
WHERE status <> 'Delivered';
