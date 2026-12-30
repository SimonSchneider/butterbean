-- What lets a program download everything a user can see, for a backup.
CREATE TABLE backup_tokens (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    hash       TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    used_at    INTEGER -- NULL if it never was
) STRICT;
CREATE INDEX backup_tokens_by_user ON backup_tokens (user_id);
