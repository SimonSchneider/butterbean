CREATE TABLE users (
    id         TEXT PRIMARY KEY,
    issuer     TEXT NOT NULL,
    subject    TEXT NOT NULL,
    name       TEXT NOT NULL,
    email      TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (issuer, subject)
) STRICT;

CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
) STRICT;

-- A scope is the unit of sharing. Its id is also the id of its root entity.
CREATE TABLE scopes (
    id         TEXT PRIMARY KEY,
    type       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    deleted_at INTEGER
) STRICT;

-- Who can use a scope: a user directly, or everyone in a household.
-- Roles are ordered: 1 viewer, 2 editor, 3 owner.
CREATE TABLE grants (
    scope_id     TEXT NOT NULL REFERENCES scopes (id),
    user_id      TEXT REFERENCES users (id) ON DELETE CASCADE,
    household_id TEXT REFERENCES scopes (id),
    role         INTEGER NOT NULL CHECK (role BETWEEN 1 AND 3),
    CHECK ((user_id IS NULL) <> (household_id IS NULL)),
    UNIQUE (scope_id, user_id),
    UNIQUE (scope_id, household_id)
) STRICT;
CREATE INDEX grants_by_user ON grants (user_id);
CREATE INDEX grants_by_household ON grants (household_id);

CREATE TABLE invites (
    id         TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    scope_id   TEXT NOT NULL REFERENCES scopes (id),
    role       INTEGER NOT NULL CHECK (role BETWEEN 1 AND 3),
    created_by TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
) STRICT;

-- Every way a user can reach a live scope. A user may appear more than once
-- per scope; the highest role counts. Through a household, nobody gets more
-- than their role in that household.
CREATE VIEW access AS
SELECT g.scope_id, g.user_id, g.role
FROM grants g
JOIN scopes s ON s.id = g.scope_id AND s.deleted_at IS NULL
WHERE g.user_id IS NOT NULL
UNION ALL
SELECT g.scope_id, m.user_id, min(g.role, m.role)
FROM grants g
JOIN scopes s ON s.id = g.scope_id AND s.deleted_at IS NULL
JOIN scopes h ON h.id = g.household_id AND h.deleted_at IS NULL
JOIN grants m ON m.scope_id = g.household_id AND m.user_id IS NOT NULL;

-- All synced data. fields and stamps are JSON objects keyed by field name;
-- a stamp records when the field was last written, and by which device.
CREATE TABLE entities (
    id       TEXT PRIMARY KEY,
    type     TEXT NOT NULL,
    scope_id TEXT NOT NULL REFERENCES scopes (id),
    seq      INTEGER NOT NULL,
    deleted  INTEGER NOT NULL DEFAULT 0,
    fields   TEXT NOT NULL,
    stamps   TEXT NOT NULL
) STRICT;
CREATE INDEX entities_by_scope ON entities (scope_id, seq);

-- The last sequence number handed out. Bumped on every change to an entity.
CREATE TABLE sync_state (
    id  INTEGER PRIMARY KEY CHECK (id = 1),
    seq INTEGER NOT NULL
) STRICT;
INSERT INTO sync_state (id, seq) VALUES (1, 0);
