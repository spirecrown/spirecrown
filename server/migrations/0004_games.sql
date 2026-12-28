-- Finished online games, each at /g/<id>. A game with no signed-in player is deleted 30 days
-- after it ends (expires_at); a game with one is kept while an account in it exists. Names are
-- read from accounts, so a rename or a deletion reaches every game at once.
CREATE TABLE games (
  id TEXT PRIMARY KEY,            -- 10 Crockford base32 characters
  room TEXT,                      -- the room it was played in, for a sign-up's claim, while a
                                  -- guest seat's token hash may be kept
  ended_at INTEGER NOT NULL,
  expires_at INTEGER,             -- ended_at + GUEST_GAME_MS while no seat has an account
  rules INTEGER NOT NULL,         -- the engine's RULES_VERSION it was played under
  turn_time TEXT NOT NULL CHECK (turn_time IN ('standard', 'long')),
  turns INTEGER NOT NULL,
  result TEXT NOT NULL,           -- the engine's Result as JSON
  north_id TEXT REFERENCES accounts (id) ON DELETE SET NULL,
  south_id TEXT REFERENCES accounts (id) ON DELETE SET NULL,
  north_signed INTEGER NOT NULL,  -- 1 if the seat had an account: a null id is then deleted
  south_signed INTEGER NOT NULL,
  north_token TEXT,               -- SHA-256 of a guest seat's token, until claimed or SEAT_HASH_MS
  south_token TEXT,
  game BLOB NOT NULL              -- gzip of {setup, seed, commitment, record, final} as JSON
) STRICT;
CREATE INDEX games_by_north ON games (north_id, ended_at) WHERE north_id IS NOT NULL;
CREATE INDEX games_by_south ON games (south_id, ended_at) WHERE south_id IS NOT NULL;
CREATE INDEX games_by_room ON games (room) WHERE room IS NOT NULL;
CREATE INDEX games_expiring ON games (expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX games_with_tokens ON games (ended_at) WHERE room IS NOT NULL;
