-- Moderation: who moderates, players' reports, and the log of every action. The log has no
-- foreign key, so deleting an account never touches it, and triggers refuse to change it.
ALTER TABLE accounts ADD COLUMN closed_at INTEGER;     -- set while a moderator has it closed
ALTER TABLE accounts ADD COLUMN muted_until INTEGER;   -- its phrases are refused until then
ALTER TABLE accounts ADD COLUMN rename_due INTEGER NOT NULL DEFAULT 0; -- 1 after a name reset
ALTER TABLE sessions ADD COLUMN user_verified_at INTEGER; -- the last proof with the UV flag
CREATE TABLE moderators (
  account_id TEXT PRIMARY KEY REFERENCES accounts (id), -- moderator_account_deleted removes it
  added_at INTEGER NOT NULL
) STRICT;
CREATE TABLE reports (
  id TEXT PRIMARY KEY,               -- 26 Crockford base32 characters
  created_at INTEGER NOT NULL,
  reporter_id TEXT REFERENCES accounts (id) ON DELETE SET NULL, -- null once it is deleted
  reported_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  reported_name TEXT NOT NULL,       -- as it was in the game
  reason TEXT NOT NULL CHECK (reason IN ('name', 'cheating', 'conduct', 'other')),
  note TEXT NOT NULL,                -- '' for none
  room TEXT NOT NULL,
  game TEXT NOT NULL,                -- the GameSnapshot as JSON
  resolved_at INTEGER,
  outcome TEXT CHECK (outcome IN ('acted', 'dismissed')),
  UNIQUE (reporter_id, room, reported_id)
) STRICT;
CREATE INDEX reports_open ON reports (reported_id) WHERE resolved_at IS NULL;
CREATE INDEX reports_by_reporter ON reports (reporter_id, created_at);
CREATE TABLE mod_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  moderator_id TEXT,                 -- null for a change made in the database itself
  moderator_name TEXT,
  account_id TEXT NOT NULL,
  account_name TEXT NOT NULL,        -- the name before the action
  action TEXT NOT NULL,              -- protocol ACTIONS, 'grant', or 'revoke'
  term TEXT,
  reason TEXT NOT NULL,              -- the moderator's words, which the player reads
  ends_at INTEGER,                   -- a mute's end
  new_name TEXT,                     -- a rename's placeholder
  reports INTEGER NOT NULL DEFAULT 0 -- how many open reports it resolved
) STRICT;
CREATE INDEX mod_log_by_account ON mod_log (account_id, id);
CREATE TRIGGER mod_log_unchanged BEFORE UPDATE ON mod_log
BEGIN SELECT RAISE(ABORT, 'The moderation log cannot be changed.'); END;
-- INSERT OR REPLACE deletes the row it replaces without firing mod_log_kept.
CREATE TRIGGER mod_log_not_replaced BEFORE INSERT ON mod_log
WHEN NEW.id IN (SELECT id FROM mod_log)
BEGIN SELECT RAISE(ABORT, 'The moderation log cannot be changed.'); END;
-- Three years, MOD_LOG_MS in server/src/limits.ts; a test holds the two equal.
CREATE TRIGGER mod_log_kept BEFORE DELETE ON mod_log
WHEN OLD.at > unixepoch() * 1000 - 94608000000
BEGIN SELECT RAISE(ABORT, 'The moderation log keeps rows for three years.'); END;
CREATE TRIGGER moderator_granted AFTER INSERT ON moderators
BEGIN
  INSERT INTO mod_log (at, account_id, account_name, action, reason)
  SELECT NEW.added_at, id, name, 'grant', 'Made a moderator in the database.'
  FROM accounts WHERE id = NEW.account_id;
END;
CREATE TRIGGER moderator_revoked AFTER DELETE ON moderators
BEGIN
  INSERT INTO mod_log (at, account_id, account_name, action, reason)
  SELECT unixepoch() * 1000, id, name, 'revoke', 'No longer a moderator.'
  FROM accounts WHERE id = OLD.account_id;
END;
-- A moderator who deletes their account is revoked first, while the log can still read the name.
CREATE TRIGGER moderator_account_deleted BEFORE DELETE ON accounts
BEGIN DELETE FROM moderators WHERE account_id = OLD.id; END;
