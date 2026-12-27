-- Edits that were combined with others' by what they changed. A device sends an
-- edit again if it didn't get our answer, and "add 300 g" should count once.
CREATE TABLE merged_edits (
    stamp TEXT PRIMARY KEY,
    at    INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX merged_edits_by_time ON merged_edits (at);
