-- A refund is a payment with a negative amount. The old table only allowed positive ones, so it is copied to a new one.
CREATE TABLE payments_new (
  id TEXT PRIMARY KEY,
  shoot_id TEXT NOT NULL REFERENCES shoots (id),
  date TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents <> 0),
  note TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
INSERT INTO payments_new (id, shoot_id, date, amount_cents, note, version, created_at, deleted_at)
SELECT id, shoot_id, date, amount_cents, note, version, created_at, deleted_at FROM payments;
DROP TABLE payments;
ALTER TABLE payments_new RENAME TO payments;
CREATE INDEX payments_shoot ON payments (shoot_id);

-- A cancelled shoot keeps its payments but owes nothing more, and the Home page stops asking about it.
ALTER TABLE shoots ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0;
