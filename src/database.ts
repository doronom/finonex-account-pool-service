import Database from 'better-sqlite3';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS inventories (
    id         TEXT PRIMARY KEY,
    is_current INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS accounts (
    inventory_id TEXT NOT NULL REFERENCES inventories (id),
    account_id   TEXT NOT NULL,
    type         TEXT NOT NULL,
    credentials  TEXT NOT NULL,
    PRIMARY KEY (inventory_id, account_id)
  );
  CREATE INDEX IF NOT EXISTS accounts_by_type ON accounts (inventory_id, type);

  CREATE TABLE IF NOT EXISTS leases (
    id              TEXT PRIMARY KEY,
    inventory_id    TEXT NOT NULL REFERENCES inventories (id),
    status          TEXT NOT NULL CHECK (status IN ('active', 'ended')),
    end_reason      TEXT CHECK (end_reason IN ('released', 'expired', 'replaced')),
    expires_at      INTEGER NOT NULL,
    idempotency_key TEXT UNIQUE,
    request         TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS leases_by_status ON leases (status, expires_at);

  CREATE TABLE IF NOT EXISTS lease_accounts (
    lease_id     TEXT NOT NULL REFERENCES leases (id),
    inventory_id TEXT NOT NULL,
    account_id   TEXT NOT NULL,
    PRIMARY KEY (lease_id, account_id),
    FOREIGN KEY (inventory_id, account_id) REFERENCES accounts (inventory_id, account_id)
  );
`;

export function openDatabase(path: string): Database.Database {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}
