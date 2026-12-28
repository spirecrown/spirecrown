-- The leaderboard (/leaderboard): the top accounts by rating, remade every 10 minutes by a
-- Cron Trigger. Each row keeps the rating its account had then; the name is read from accounts,
-- so a rename or a deletion shows at once.
CREATE TABLE leaderboard (
  rank INTEGER PRIMARY KEY,          -- 1 for the highest
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  rating INTEGER NOT NULL            -- rounded, as the page shows it
) STRICT;
CREATE INDEX leaderboard_by_account ON leaderboard (account_id);
-- When the list was last made; one row.
CREATE TABLE leaderboard_refreshed (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  at INTEGER NOT NULL
) STRICT;
-- A refresh reads only the accounts with a rated game in the window.
CREATE INDEX accounts_rated ON accounts (rated_at) WHERE rated_at IS NOT NULL;
