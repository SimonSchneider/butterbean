-- Passkeys, a way to sign in without a login provider. Users who only have
-- those have the issuer "passkey", and their own id as the subject.
CREATE TABLE passkeys (
    id         TEXT PRIMARY KEY, -- chosen by the device, as base64url
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    public_key BLOB NOT NULL,    -- as SubjectPublicKeyInfo
    name       TEXT NOT NULL,    -- the device it was made on
    created_at INTEGER NOT NULL,
    used_at    INTEGER NOT NULL
) STRICT;
CREATE INDEX passkeys_by_user ON passkeys (user_id);

-- What devices were asked to sign, until they answer. For new passkeys it also
-- says whose they will be, and what gives them the right to one.
CREATE TABLE passkey_challenges (
    hash       TEXT PRIMARY KEY,
    purpose    TEXT NOT NULL,
    token_hash TEXT NOT NULL, -- of the invitation or link, if it takes one
    user_id    TEXT NOT NULL, -- empty for signing in
    name       TEXT NOT NULL, -- for a new user
    expires_at INTEGER NOT NULL
) STRICT;

-- Links that let someone add a passkey to their account on another device.
CREATE TABLE passkey_links (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
) STRICT;

-- Removing a passkey signs out the devices that used it.
ALTER TABLE sessions ADD COLUMN passkey_id TEXT REFERENCES passkeys (id) ON DELETE CASCADE;
CREATE INDEX sessions_by_passkey ON sessions (passkey_id);
