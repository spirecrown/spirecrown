-- Glicko-2 ratings (server/src/glicko.ts). Every account starts where lichess's do; rated_at is
-- the end of its last rated game, from which its deviation grows while it doesn't play.
ALTER TABLE accounts ADD COLUMN rating REAL NOT NULL DEFAULT 1500;
ALTER TABLE accounts ADD COLUMN deviation REAL NOT NULL DEFAULT 500;
ALTER TABLE accounts ADD COLUMN volatility REAL NOT NULL DEFAULT 0.09;
ALTER TABLE accounts ADD COLUMN rated_at INTEGER;
ALTER TABLE games ADD COLUMN rated INTEGER NOT NULL DEFAULT 0;  -- 1 if it changed ratings
-- Each rated game's change to each account. The before columns hold the rating as it was
-- rated, its deviation grown to the game's end. A change row is written only while the account
-- still has the rating it was computed from: otherwise account_id is null, and the batch fails.
CREATE TABLE rating_changes (
  game_id TEXT NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('north', 'south')),
  rating_before REAL NOT NULL,
  deviation_before REAL NOT NULL,
  volatility_before REAL NOT NULL,
  rating REAL NOT NULL,
  deviation REAL NOT NULL,
  volatility REAL NOT NULL,
  PRIMARY KEY (game_id, account_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX rating_changes_by_account ON rating_changes (account_id, at);
