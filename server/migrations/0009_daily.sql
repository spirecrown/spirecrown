-- Daily games. The archive's turn_time check widens to the daily turn times; SQLite can't alter
-- a CHECK, so games is rebuilt, and the rows that point at it are kept aside first, since
-- dropping it cascades to them even with checks deferred (Cloudflare, D1 foreign keys).
PRAGMA defer_foreign_keys = true;
CREATE TABLE kept_rating_changes AS SELECT * FROM rating_changes;
CREATE TABLE kept_game_units AS SELECT * FROM game_units;
CREATE TABLE games_new (
  id TEXT PRIMARY KEY,            -- 10 Crockford base32 characters
  room TEXT,                      -- the room it was played in, for a sign-up's claim, while a
                                  -- guest seat's token hash may be kept
  ended_at INTEGER NOT NULL,
  expires_at INTEGER,             -- ended_at + GUEST_GAME_MS while no seat has an account
  rules INTEGER NOT NULL,         -- the engine's RULES_VERSION it was played under
  turn_time TEXT NOT NULL CHECK (turn_time IN ('standard', 'long', 'day', 'three-days')),
  turns INTEGER NOT NULL,
  result TEXT NOT NULL,           -- the engine's Result as JSON
  north_id TEXT REFERENCES accounts (id) ON DELETE SET NULL,
  south_id TEXT REFERENCES accounts (id) ON DELETE SET NULL,
  north_signed INTEGER NOT NULL,  -- 1 if the seat had an account: a null id is then deleted
  south_signed INTEGER NOT NULL,
  north_token TEXT,               -- SHA-256 of a guest seat's token, until claimed or SEAT_HASH_MS
  south_token TEXT,
  game BLOB NOT NULL,             -- gzip of {setup, seed, commitment, record, final} as JSON
  rated INTEGER NOT NULL DEFAULT 0  -- 1 if it changed ratings
) STRICT;
INSERT INTO games_new SELECT * FROM games ORDER BY rowid;
DROP TABLE games;
ALTER TABLE games_new RENAME TO games;
INSERT INTO rating_changes SELECT * FROM kept_rating_changes;
INSERT INTO game_units SELECT * FROM kept_game_units;
DROP TABLE kept_rating_changes;
DROP TABLE kept_game_units;
CREATE INDEX games_by_north ON games (north_id, ended_at) WHERE north_id IS NOT NULL;
CREATE INDEX games_by_south ON games (south_id, ended_at) WHERE south_id IS NOT NULL;
CREATE INDEX games_by_room ON games (room) WHERE room IS NOT NULL;
CREATE INDEX games_expiring ON games (expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX games_with_tokens ON games (ended_at) WHERE room IS NOT NULL;

-- The daily games each account is in, waiting or in play: what "My games", the limit, and
-- Quick game read. The room is the authority and writes each change here; a finished game's
-- rows are deleted, and the archive keeps it.
CREATE TABLE daily_games (
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  room TEXT NOT NULL,
  turn_time TEXT NOT NULL CHECK (turn_time IN ('day', 'three-days')),
  arena INTEGER NOT NULL,          -- 1 for a room open in the arenas
  since INTEGER NOT NULL,          -- when the account took its seat
  opponent_id TEXT REFERENCES accounts (id) ON DELETE SET NULL,
  begun INTEGER NOT NULL DEFAULT 0,
  to_move INTEGER NOT NULL DEFAULT 0,  -- 1 while it is this account's turn
  deadline INTEGER,                -- the turn's deadline once the game has begun
  offered_at INTEGER,              -- when Quick game last handed this open arena to a sitter
  PRIMARY KEY (account_id, room)
) STRICT, WITHOUT ROWID;
CREATE INDEX daily_games_by_room ON daily_games (room);
CREATE INDEX daily_arenas ON daily_games (turn_time, since) WHERE arena = 1 AND begun = 0;
