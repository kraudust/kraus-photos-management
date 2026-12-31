-- Give US phone numbers already saved the format new ones get. Anything else stays as typed.
WITH bare AS (
  SELECT id, replace(replace(replace(replace(replace(replace(phone, ' ', ''), '(', ''), ')', ''), '-', ''), '.', ''), '+1', '1') AS d FROM contacts
), us AS (
  SELECT id, substr(d, -10) AS d FROM bare
  WHERE d NOT GLOB '*[^0-9]*' AND (length(d) = 10 OR (length(d) = 11 AND d LIKE '1%')) AND substr(d, -10, 1) >= '2'
)
UPDATE contacts SET phone = '(' || substr(us.d, 1, 3) || ') ' || substr(us.d, 4, 3) || '-' || substr(us.d, 7), version = version + 1
FROM us WHERE us.id = contacts.id AND contacts.phone <> '(' || substr(us.d, 1, 3) || ') ' || substr(us.d, 4, 3) || '-' || substr(us.d, 7);
