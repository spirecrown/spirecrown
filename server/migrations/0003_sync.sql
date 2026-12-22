-- Teams and settings that follow an account: one row an item, the newer change winning. A
-- deleted team stays as a row with no value for a year (TOMBSTONE_MS), so that an older copy on
-- another device can't bring it back.
CREATE TABLE synced (
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,             -- protocol SYNC_KINDS
  key TEXT NOT NULL,              -- a team's id, or a setting's name
  value TEXT,                     -- protocol teamValue, or the option; null once deleted
  at INTEGER NOT NULL,            -- the change's stamp
  PRIMARY KEY (account_id, kind, key)
) STRICT, WITHOUT ROWID;
