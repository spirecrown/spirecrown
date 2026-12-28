-- Web Push subscriptions: one a sign-in, as lichess keys them, so that signing out, the end of
-- a session, or deleting the account stops that browser's notifications by the cascade.
CREATE TABLE push_subscriptions (
  session_hash TEXT PRIMARY KEY REFERENCES sessions (hash) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,   -- the push service's address for this browser
  p256dh TEXT NOT NULL,            -- the browser's P-256 public key, base64url
  auth TEXT NOT NULL,              -- the browser's 16-byte secret, base64url
  added_at INTEGER NOT NULL,
  seen_at INTEGER NOT NULL         -- the last time a page posted it; the newest PUSH_DEVICES are sent
) STRICT;
