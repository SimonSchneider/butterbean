-- Programs that may read and change a user's recipes over MCP, such as Claude.
-- They sign in with OAuth: the user allows one in the app, which gives it a
-- code, and the code gets it an access token and a refresh token.
CREATE TABLE agent_codes (
    hash         TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    client_hash  TEXT NOT NULL,
    name         TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    challenge    TEXT NOT NULL, -- PKCE, always S256
    expires_at   INTEGER NOT NULL
) STRICT;

CREATE TABLE agents (
    id                TEXT PRIMARY KEY,
    user_id           TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    client_hash       TEXT NOT NULL,
    name              TEXT NOT NULL,          -- as the program calls itself
    created_at        INTEGER NOT NULL,
    used_at           INTEGER NOT NULL,       -- when it last got tokens
    access_hash       TEXT NOT NULL UNIQUE,
    access_expires_at INTEGER NOT NULL,
    refresh_hash      TEXT NOT NULL UNIQUE,   -- a new one each time it's used
    previous_hash     TEXT UNIQUE,            -- the one before
    expires_at        INTEGER NOT NULL        -- unless it's used before that
) STRICT;
CREATE INDEX agents_by_user ON agents (user_id);

-- What belongs to a recipe, without reading its whole book.
CREATE INDEX recipe_parts ON entities (json_extract(fields, '$.recipe')) WHERE type IN ('ingredient', 'step', 'recipeTag');
