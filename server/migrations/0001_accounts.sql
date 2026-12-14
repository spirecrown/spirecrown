-- Accounts and how they sign in. Every table is STRICT, and everything an account owns goes
-- with it by ON DELETE CASCADE, so deleting the account erases it in one statement.
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,            -- 26 Crockford base32 characters; also the WebAuthn user handle
  name TEXT NOT NULL,             -- as the player typed it
  name_key TEXT NOT NULL UNIQUE,  -- nameKeys(name)[0], by case
  look_key TEXT NOT NULL UNIQUE,  -- nameKeys(name)[1], by lookalike
  created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE passkeys (
  id TEXT PRIMARY KEY,            -- the credential id, base64url
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL,
  transports TEXT NOT NULL,       -- a JSON array, given back in allowCredentials
  synced INTEGER NOT NULL,        -- the backup-state flag
  added_at INTEGER NOT NULL,
  used_at INTEGER
) STRICT;
CREATE INDEX passkeys_by_account ON passkeys (account_id);
CREATE TABLE recovery_codes (
  hash TEXT PRIMARY KEY,          -- SHA-256 of the normalized code
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE
) STRICT;
CREATE INDEX recovery_codes_by_account ON recovery_codes (account_id);
CREATE TABLE sessions (
  hash TEXT PRIMARY KEY,          -- SHA-256 of the token
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  verified_at INTEGER NOT NULL    -- the last proof; fresh for FRESH_MS after it
) STRICT;
CREATE INDEX sessions_by_account ON sessions (account_id);
CREATE TABLE challenges (
  id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,        -- base64url, as the options carried it
  purpose TEXT NOT NULL CHECK (purpose IN ('sign-up', 'sign-in', 'add', 'confirm')),
  account_id TEXT REFERENCES accounts (id) ON DELETE CASCADE, -- for 'add' and 'confirm'
  new_id TEXT,                    -- for 'sign-up': the id the account will have
  name TEXT,                      -- for 'sign-up'
  expires_at INTEGER NOT NULL
) STRICT;
CREATE TABLE app_codes (
  hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  challenge TEXT NOT NULL,        -- the app's S256 challenge
  verified_at INTEGER NOT NULL,   -- the last proof of the session that asked; the app's keeps it
  expires_at INTEGER NOT NULL
) STRICT;
CREATE TABLE retired_names (
  name_key TEXT PRIMARY KEY,
  look_key TEXT NOT NULL UNIQUE
) STRICT;
