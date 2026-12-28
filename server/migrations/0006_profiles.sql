-- Profiles (/@/<name>). Each archived game's unit types per side, for a profile's units played
-- most, written with the game.
CREATE TABLE game_units (
  game_id TEXT NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('north', 'south')),
  unit TEXT NOT NULL,             -- the engine's UnitType
  PRIMARY KEY (game_id, side, unit)
) STRICT, WITHOUT ROWID;
-- When a moderator last reset the account's rating: a profile's chart and rated games start after
-- it. The log's rows are deleted after three years, so the account keeps it; a reset before this
-- migration is taken from the log.
ALTER TABLE accounts ADD COLUMN rating_reset_at INTEGER;
UPDATE accounts SET rating_reset_at = (
  SELECT max(at) FROM mod_log WHERE account_id = accounts.id AND action = 'reset-rating'
);
-- Reports sent from a profile name no game, so room and game become nullable, null together.
-- SQLite can't drop a NOT NULL, so the table is rebuilt, its rows copied in rowid order.
PRAGMA defer_foreign_keys = true;
CREATE TABLE reports_new (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  reporter_id TEXT REFERENCES accounts (id) ON DELETE SET NULL,
  reported_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  reported_name TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('name', 'cheating', 'conduct', 'other')),
  note TEXT NOT NULL,
  room TEXT,                         -- null for a report from a profile
  game TEXT,                         -- the GameSnapshot as JSON; null with room
  resolved_at INTEGER,
  outcome TEXT CHECK (outcome IN ('acted', 'dismissed')),
  CHECK ((room IS NULL) = (game IS NULL)),
  CHECK (room IS NOT NULL OR reason = 'name'),
  UNIQUE (reporter_id, room, reported_id)
) STRICT;
INSERT INTO reports_new SELECT * FROM reports ORDER BY rowid;
DROP TABLE reports;
ALTER TABLE reports_new RENAME TO reports;
CREATE INDEX reports_open ON reports (reported_id) WHERE resolved_at IS NULL;
CREATE INDEX reports_by_reporter ON reports (reporter_id, created_at);
-- One open name report per reporter and player; UNIQUE above treats null rooms as distinct.
CREATE UNIQUE INDEX reports_from_profile ON reports (reporter_id, reported_id)
  WHERE room IS NULL AND resolved_at IS NULL;
