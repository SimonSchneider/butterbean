-- The parts of a recipe include the recipes that it uses.
DROP INDEX recipe_parts;
CREATE INDEX recipe_parts ON entities (json_extract(fields, '$.recipe')) WHERE type IN ('ingredient', 'step', 'recipeTag', 'subrecipe');
