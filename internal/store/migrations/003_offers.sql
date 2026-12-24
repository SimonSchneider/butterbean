-- What was last read from a store chain's website, as JSON. The row with an
-- empty branch holds the chain's list of branches, the others hold the offers
-- of one branch. Nothing here is synced or belongs to a user.
CREATE TABLE feeds (
    chain      TEXT NOT NULL,
    branch     TEXT NOT NULL,
    data       TEXT,              -- null until read successfully
    fetched_at INTEGER,           -- when data was read
    retry_at   INTEGER,           -- set while the last attempt failed
    PRIMARY KEY (chain, branch)
) STRICT;
