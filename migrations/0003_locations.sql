-- Places you drive to, with the usual round trip in hundredths of a mile. Shoots and trips refer to them by name.
CREATE TABLE locations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  miles_x100 INTEGER CHECK (miles_x100 > 0),
  address TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE UNIQUE INDEX locations_name ON locations (name COLLATE NOCASE) WHERE deleted_at IS NULL;

-- For shoots that needed no driving of their own, so the Home page stops asking.
ALTER TABLE shoots ADD COLUMN no_mileage INTEGER NOT NULL DEFAULT 0;

-- Start with every place already used, with the miles from its latest trip.
INSERT OR IGNORE INTO locations (id, name, miles_x100, created_at)
SELECT lower(hex(randomblob(16))), place,
  (SELECT t.miles_x100 FROM trips t WHERE t.place = p.place COLLATE NOCASE AND t.deleted_at IS NULL ORDER BY t.date DESC LIMIT 1),
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM (SELECT place FROM trips WHERE deleted_at IS NULL UNION SELECT place FROM shoots WHERE deleted_at IS NULL) p
WHERE place <> '';
