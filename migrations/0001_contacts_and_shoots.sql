CREATE TABLE contacts (
  id TEXT PRIMARY KEY,
  first TEXT NOT NULL,
  last TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  on_email_list INTEGER NOT NULL DEFAULT 1 CHECK (on_email_list IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE shoot_types (
  name TEXT PRIMARY KEY,
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  sort INTEGER NOT NULL
);
INSERT INTO shoot_types (name, price_cents, sort) VALUES
  ('Mini', 13500, 1), ('Family', 45000, 2), ('Senior', 30000, 3), ('Couple', 35000, 4), ('Wedding', 90000, 5);

-- Rates are in hundredths of a percent: 610 is 6.1%. Each shoot uses the rate in force on its date.
CREATE TABLE tax_rates (
  starts_on TEXT PRIMARY KEY,
  state_bp INTEGER NOT NULL,
  city_bp INTEGER NOT NULL
);
INSERT INTO tax_rates (starts_on, state_bp, city_bp) VALUES ('2000-01-01', 610, 250);

-- Money is always whole cents.
CREATE TABLE shoots (
  id TEXT PRIMARY KEY,
  contact_id TEXT NOT NULL REFERENCES contacts (id),
  name TEXT NOT NULL,
  type TEXT NOT NULL REFERENCES shoot_types (name),
  date TEXT NOT NULL,
  place TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  status TEXT NOT NULL DEFAULT 'Booked' CHECK (status IN ('Booked', 'Shot', 'Editing', 'Delivered')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX shoots_contact ON shoots (contact_id);

-- The PDF itself is in file storage under file_key.
CREATE TABLE contracts (
  id TEXT PRIMARY KEY,
  shoot_id TEXT NOT NULL REFERENCES shoots (id),
  file_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX contracts_shoot ON contracts (shoot_id);

-- Who changed what, and when. before/after are JSON copies of the record.
CREATE TABLE changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  who TEXT NOT NULL,
  action TEXT NOT NULL,
  kind TEXT NOT NULL,
  record_id TEXT NOT NULL,
  label TEXT NOT NULL,
  before TEXT,
  after TEXT
);
CREATE INDEX changes_record ON changes (record_id);
