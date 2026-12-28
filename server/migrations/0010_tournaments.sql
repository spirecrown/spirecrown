-- Arena tournaments. The Durable Object of each is the authority while it runs and writes its
-- row here as it changes; the names are read from accounts, so a rename or a deletion shows at
-- once, and a tournament's own name is made from its kind and its creator.
CREATE TABLE tournaments (
  id TEXT PRIMARY KEY,                -- 8 Crockford base32 characters
  kind TEXT NOT NULL CHECK (kind IN ('weekly', 'player')),
  created_by TEXT REFERENCES accounts (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  starts_at INTEGER NOT NULL,
  minutes INTEGER NOT NULL,
  turn_time TEXT NOT NULL CHECK (turn_time IN ('standard', 'long')),
  rated INTEGER NOT NULL,
  listed INTEGER NOT NULL,
  rated_games INTEGER,                -- the entry condition: rated games needed to join
  -- A cancelled tournament's row stays a day, so that it counts toward its creator's daily limit.
  status TEXT NOT NULL DEFAULT 'created'
    CHECK (status IN ('created', 'started', 'finished', 'cancelled')),
  players INTEGER NOT NULL DEFAULT 0,
  winner_id TEXT REFERENCES accounts (id) ON DELETE SET NULL,
  CHECK (rated = 0 OR (turn_time = 'standard' AND listed = 1))
) STRICT;
-- One Weekly Arena a start time, so the daily trigger can make it again safely.
CREATE UNIQUE INDEX tournaments_weekly ON tournaments (starts_at) WHERE kind = 'weekly';
CREATE INDEX tournaments_listed ON tournaments (status, starts_at) WHERE listed = 1;
CREATE INDEX tournaments_by_creator ON tournaments (created_by, created_at)
  WHERE created_by IS NOT NULL;
-- A finished tournament's standings, written once at its end. A deleted account's rows stay,
-- with no account, as "a deleted player".
CREATE TABLE tournament_players (
  tournament_id TEXT NOT NULL REFERENCES tournaments (id) ON DELETE CASCADE,
  rank INTEGER NOT NULL,
  account_id TEXT REFERENCES accounts (id) ON DELETE SET NULL,
  rating INTEGER NOT NULL,            -- at the end, rounded
  provisional INTEGER NOT NULL,
  points INTEGER NOT NULL,
  results TEXT NOT NULL,              -- each game's points, oldest first, as JSON
  fire INTEGER NOT NULL,
  performance INTEGER,                -- null with no game
  PRIMARY KEY (tournament_id, rank)
) STRICT, WITHOUT ROWID;
CREATE INDEX tournament_players_by_account ON tournament_players (account_id, tournament_id)
  WHERE account_id IS NOT NULL;
-- The tournament a game was part of.
ALTER TABLE games ADD COLUMN tournament_id TEXT REFERENCES tournaments (id) ON DELETE SET NULL;
