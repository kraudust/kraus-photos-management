CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  shoot_id TEXT NOT NULL REFERENCES shoots (id),
  date TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  note TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX payments_shoot ON payments (shoot_id);

CREATE TABLE expenses (
  id TEXT PRIMARY KEY,
  shoot_id TEXT REFERENCES shoots (id),
  date TEXT NOT NULL,
  what TEXT NOT NULL,
  category TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX expenses_shoot ON expenses (shoot_id);

-- Miles are stored in hundredths: 3280 is 32.8 miles.
CREATE TABLE trips (
  id TEXT PRIMARY KEY,
  shoot_id TEXT REFERENCES shoots (id),
  date TEXT NOT NULL,
  place TEXT NOT NULL,
  miles_x100 INTEGER NOT NULL CHECK (miles_x100 > 0),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX trips_shoot ON trips (shoot_id);

-- No shoot means general overhead.
CREATE TABLE time_entries (
  id TEXT PRIMARY KEY,
  shoot_id TEXT REFERENCES shoots (id),
  date TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('Photoshoot', 'Editing', 'TV Editing', 'Overhead', 'Travel')),
  minutes INTEGER NOT NULL CHECK (minutes > 0),
  person TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('Timer', 'Typed in')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX time_shoot ON time_entries (shoot_id);

-- One running timer per person. It lives here, so closing the browser doesn't stop it.
CREATE TABLE timers (
  person TEXT PRIMARY KEY,
  shoot_id TEXT REFERENCES shoots (id),
  type TEXT NOT NULL,
  started_at TEXT NOT NULL
);

-- For shoots whose photoshoot time was never tracked, so the Home page stops asking.
ALTER TABLE shoots ADD COLUMN time_unknown INTEGER NOT NULL DEFAULT 0;

-- IRS business rate in tenths of a cent per mile: 725 is 72.5 cents.
CREATE TABLE mileage_rates (starts_on TEXT PRIMARY KEY, tenth_cents INTEGER NOT NULL CHECK (tenth_cents > 0));
INSERT INTO mileage_rates (starts_on, tenth_cents) VALUES
  ('2021-01-01', 560), ('2022-01-01', 585), ('2022-07-01', 625), ('2023-01-01', 655), ('2024-01-01', 670),
  ('2025-01-01', 700), ('2026-01-01', 725), ('2026-07-01', 760), ('2027-01-01', 765);

-- A filed quarter is locked. gross and tax are what was entered on AZTaxes.
CREATE TABLE filed_quarters (
  quarter TEXT PRIMARY KEY,
  filed_on TEXT NOT NULL,
  collected_cents INTEGER NOT NULL,
  tips_cents INTEGER NOT NULL,
  gross_cents INTEGER NOT NULL,
  tax_cents INTEGER NOT NULL
);

CREATE TABLE backups (at TEXT PRIMARY KEY, kind TEXT NOT NULL, who TEXT NOT NULL);
