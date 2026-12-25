-- For the questions that are about everybody's data: who sees a photo, which
-- photos are used, and which stores' offers to read.
CREATE INDEX recipes_by_photo ON entities (json_extract(fields, '$.photo')) WHERE type = 'recipe';
CREATE INDEX shops ON entities (scope_id) WHERE type = 'shop';
