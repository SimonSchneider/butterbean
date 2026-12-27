-- A restored database can hand out the same sequence number for a different
-- change. Give each position that a device sees a random, JSON-safe handle.
CREATE TABLE sync_cursors (
    seq INTEGER PRIMARY KEY,
    cursor INTEGER NOT NULL UNIQUE,
    issued_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sync_cursors_by_time ON sync_cursors (issued_at);
