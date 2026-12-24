-- Photos of recipes, kept in the database so that one file holds everything.
-- A recipe's field "photo" has the id. unused_since is set while no recipe does.
CREATE TABLE photos (
    id           TEXT PRIMARY KEY,
    type         TEXT NOT NULL,
    created_at   INTEGER NOT NULL,
    unused_since INTEGER,
    data         BLOB NOT NULL
) STRICT;
