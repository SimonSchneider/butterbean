package store

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"unicode/utf16"

	"github.com/simonschneider/butterbean/internal/schema"
)

// The app reads and writes recipes on the device. What's here does the same on
// the server, for agents. It goes through apply like any device's edits, so
// access, limits and merging are the same.

// ErrChanged means that a recipe isn't what the caller thinks it is.
var ErrChanged = errors.New("the recipe has changed since it was read")

// MaxRecipes is how many recipes can be read at once.
const MaxRecipes = 20

// RecipeSummary is a recipe in the list of all of them.
type RecipeSummary struct {
	ID    string   `json:"id"`
	Title string   `json:"title"`
	Book  string   `json:"book"`
	Tags  []string `json:"tags,omitempty"`
	// Ingredients counts them without headings, and Prepared those that say how to prepare them.
	Ingredients int  `json:"ingredients"`
	Prepared    int  `json:"prepared"`
	ReadOnly    bool `json:"read_only,omitempty"`
}

// Line is one ingredient or step, or a heading above some of them.
type Line struct {
	ID          string `json:"id"`
	Text        string `json:"text"`
	Heading     bool   `json:"heading,omitempty"`
	Preparation string `json:"preparation,omitempty"`

	position float64
}

// Subrecipe is another recipe that a recipe uses as one of its parts.
type Subrecipe struct {
	Recipe  string  `json:"recipe"`
	Title   string  `json:"title"`
	Batches float64 `json:"batches"`

	id       string
	position float64
}

// Recipe is a whole recipe.
type Recipe struct {
	ID           string   `json:"id"`
	Version      string   `json:"version"` // differs after any change
	Book         string   `json:"book"`
	ReadOnly     bool     `json:"read_only,omitempty"`
	Title        string   `json:"title"`
	Servings     float64  `json:"servings,omitempty"`
	ServingsUnit string   `json:"servings_unit,omitempty"`
	PrepMinutes  float64  `json:"prep_minutes,omitempty"`
	CookMinutes  float64  `json:"cook_minutes,omitempty"`
	Tags         []string `json:"tags"`
	// Subrecipes come before the recipe's own ingredients and steps.
	Subrecipes  []Subrecipe `json:"subrecipes,omitempty"`
	Ingredients []Line      `json:"ingredients"`
	Steps       []Line      `json:"steps"`
	Notes       string      `json:"notes,omitempty"`
	Source      string      `json:"source,omitempty"`

	scope string
	role  Role
	tags  []Entity
}

// RecipeChange says how a recipe should be. What's nil stays as it is.
type RecipeChange struct {
	ID      string `json:"id"`
	Version string `json:"version"`

	Title        *string  `json:"title"`
	Servings     *float64 `json:"servings"` // 0 for unknown, as with the minutes
	ServingsUnit *string  `json:"servings_unit"`
	PrepMinutes  *float64 `json:"prep_minutes"`
	CookMinutes  *float64 `json:"cook_minutes"`
	Notes        *string  `json:"notes"`

	Tags        *[]string          `json:"tags"`
	Subrecipes  *[]SubrecipeChange `json:"subrecipes"`
	Ingredients *[]LineChange      `json:"ingredients"`
	Steps       *[]LineChange      `json:"steps"`
}

// LineChange is a line as it should be. Those that are there already have an id.
type LineChange struct {
	ID          string  `json:"id"`
	Text        string  `json:"text"`
	Heading     bool    `json:"heading"`
	Preparation *string `json:"preparation"` // nil leaves it as it is
}

// SubrecipeChange is a subrecipe as it should be.
type SubrecipeChange struct {
	Recipe  string   `json:"recipe"`
	Batches *float64 `json:"batches"` // nil leaves it as it is, or means one
}

// Preparation says how to prepare one ingredient.
type Preparation struct {
	Ingredient  string `json:"ingredient"`
	Preparation string `json:"preparation"`
}

func invalid(format string, args ...any) error {
	return fmt.Errorf("%w: "+format, append([]any{ErrInvalid}, args...)...)
}

// RecipeList returns every recipe that the user can see, by title.
func (s *Store) RecipeList(ctx context.Context, userID string) ([]RecipeSummary, error) {
	type row struct {
		typ, scope, id, name, recipe string
		role                         Role
		prepared                     bool
	}
	var rows []row
	err := s.tx(ctx, func(tx *sql.Tx) (err error) {
		rows, err = collect(ctx, tx, func(r *sql.Rows, v *row) error {
			return r.Scan(&v.typ, &v.scope, &v.role, &v.id, &v.name, &v.recipe, &v.prepared)
		}, `
			WITH mine AS (SELECT scope_id, max(role) AS role FROM access WHERE user_id = ? GROUP BY scope_id)
			SELECT e.type, e.scope_id, mine.role, e.id,
			       CASE e.type WHEN 'recipe' THEN coalesce(e.fields ->> 'title', '') WHEN 'ingredient' THEN '' ELSE coalesce(e.fields ->> 'name', '') END,
			       coalesce(e.fields ->> 'recipe', ''), coalesce(e.fields ->> 'preparation', '') <> ''
			FROM mine JOIN scopes s ON s.id = mine.scope_id AND s.type = 'book'
			JOIN entities e ON e.scope_id = mine.scope_id
			WHERE NOT e.deleted AND e.type IN ('book', 'recipe', 'recipeTag', 'ingredient') AND NOT coalesce(e.fields ->> 'heading', 0)
			ORDER BY e.id`, userID)
		return err
	})
	if err != nil {
		return nil, err
	}
	books := map[string]string{}
	found := map[string]*RecipeSummary{}
	for _, r := range rows {
		switch r.typ {
		case "book":
			books[r.id] = r.name
		case "recipe":
			found[r.scope+r.id] = &RecipeSummary{ID: r.id, Title: r.name, Book: r.scope, ReadOnly: r.role < Editor}
		}
	}
	for _, r := range rows {
		recipe := found[r.scope+r.recipe]
		if recipe == nil {
			continue
		}
		switch r.typ {
		case "recipeTag":
			recipe.Tags = append(recipe.Tags, r.name)
		case "ingredient":
			recipe.Ingredients++
			if r.prepared {
				recipe.Prepared++
			}
		}
	}
	out := make([]RecipeSummary, 0, len(found))
	for _, r := range found {
		r.Book = books[r.Book]
		slices.Sort(r.Tags)
		out = append(out, *r)
	}
	slices.SortFunc(out, func(a, b RecipeSummary) int {
		return cmp.Or(cmp.Compare(strings.ToLower(a.Title), strings.ToLower(b.Title)), cmp.Compare(a.ID, b.ID))
	})
	return out, nil
}

// Recipes returns the recipes with these ids, without those that the user can't see.
func (s *Store) Recipes(ctx context.Context, userID string, ids []string) (out []Recipe, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) (err error) {
		out, err = s.recipes(ctx, tx, userID, ids)
		return err
	})
	return out, err
}

// recipeParts has to have the same condition as its index.
const recipeParts = `SELECT id, type, scope_id, seq, fields, stamps FROM entities
	WHERE type IN ('ingredient', 'step', 'recipeTag', 'subrecipe') AND json_extract(fields, '$.recipe') IN (`

func (s *Store) recipes(ctx context.Context, tx *sql.Tx, userID string, ids []string) ([]Recipe, error) {
	if len(ids) == 0 || len(ids) > MaxRecipes {
		return nil, invalid("ask for 1 to %d recipes at once", MaxRecipes)
	}
	marks, args := placeholders(ids)
	found, err := collect(ctx, tx, scanEntity, `SELECT id, type, scope_id, seq, fields, stamps FROM entities WHERE type = 'recipe' AND NOT deleted AND id IN (`+marks+`)`, args...)
	if err != nil {
		return nil, err
	}
	parts, err := collect(ctx, tx, scanEntity, recipeParts+marks+`)`, args...)
	if err != nil {
		return nil, err
	}
	var out []Recipe
	for _, id := range ids {
		i := slices.IndexFunc(found, func(e Entity) bool { return e.ID == id })
		if i < 0 || slices.ContainsFunc(out, func(r Recipe) bool { return r.ID == id }) {
			continue
		}
		e := found[i]
		role, err := roleIn(ctx, tx, userID, e.Scope)
		if err != nil {
			return nil, err
		}
		if role == NoRole {
			continue
		}
		r := Recipe{
			ID: id, scope: e.Scope, role: role, ReadOnly: role < Editor,
			Title: text(e, "title"), Servings: number(e, "servings"), ServingsUnit: text(e, "servingsUnit"),
			PrepMinutes: number(e, "prepMinutes"), CookMinutes: number(e, "cookMinutes"), Notes: text(e, "notes"), Source: text(e, "sourceUrl"),
			Tags: []string{}, Ingredients: []Line{}, Steps: []Line{},
		}
		if err := tx.QueryRowContext(ctx, `SELECT coalesce(fields ->> 'name', '') FROM entities WHERE id = ?`, e.Scope).Scan(&r.Book); err != nil {
			return nil, err
		}
		s.clock.see(e)
		latest := e.seq
		for _, p := range parts {
			// Anyone can write that something in their own book is part of this recipe.
			if p.Scope != e.Scope || text(p, "recipe") != id {
				continue
			}
			s.clock.see(p)
			latest = max(latest, p.seq)
			if isTrue(p.Fields[schema.DeletedField]) {
				continue
			}
			line := Line{ID: p.ID, Text: text(p, "text"), Heading: isTrue(p.Fields["heading"]), Preparation: text(p, "preparation"), position: number(p, "position")}
			switch p.Type {
			case "ingredient":
				r.Ingredients = append(r.Ingredients, line)
			case "step":
				r.Steps = append(r.Steps, line)
			case "recipeTag":
				r.Tags = append(r.Tags, text(p, "name"))
				r.tags = append(r.tags, p)
			case "subrecipe":
				r.Subrecipes = append(r.Subrecipes, Subrecipe{Recipe: text(p, "uses"), Title: text(p, "title"), Batches: cmp.Or(number(p, "batches"), 1), id: p.ID, position: number(p, "position")})
			}
		}
		for _, lines := range [][]Line{r.Ingredients, r.Steps} {
			slices.SortFunc(lines, func(a, b Line) int { return cmp.Or(cmp.Compare(a.position, b.position), cmp.Compare(a.ID, b.ID)) })
		}
		slices.SortFunc(r.Subrecipes, func(a, b Subrecipe) int { return cmp.Or(cmp.Compare(a.position, b.position), cmp.Compare(a.id, b.id)) })
		slices.Sort(r.Tags)
		r.Version = strconv.FormatInt(latest, 36)
		out = append(out, r)
	}
	return out, nil
}

// recipeToChange returns a recipe that the user may change.
func (s *Store) recipeToChange(ctx context.Context, tx *sql.Tx, userID, id string) (Recipe, error) {
	found, err := s.recipes(ctx, tx, userID, []string{id})
	switch {
	case err != nil:
		return Recipe{}, err
	case len(found) == 0:
		return Recipe{}, ErrNotFound
	case found[0].role < Editor:
		return Recipe{}, ErrForbidden
	}
	return found[0], nil
}

// UpdateRecipe changes a recipe, all of it or nothing. Only what differs is
// written. It returns the recipe as it is then, and the users who should sync.
func (s *Store) UpdateRecipe(ctx context.Context, userID string, c RecipeChange) (after Recipe, affected []string, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) error {
		before, err := s.recipeToChange(ctx, tx, userID, c.ID)
		if err != nil {
			return err
		}
		if c.Version != before.Version {
			return ErrChanged
		}
		ops, err := changes(before, c)
		if err != nil {
			return err
		}
		if c.Subrecipes != nil {
			more, err := s.changeSubrecipes(ctx, tx, userID, before, *c.Subrecipes)
			if err != nil {
				return err
			}
			ops = append(ops, more...)
		}
		if affected, err = s.edit(ctx, tx, userID, ops); err != nil {
			return err
		}
		after, err = s.recipeToChange(ctx, tx, userID, c.ID)
		return err
	})
	return after, affected, err
}

func changes(before Recipe, c RecipeChange) ([]Op, error) {
	fields := map[string]any{}
	for _, f := range []struct {
		name string
		to   *string
		from string
	}{{"title", c.Title, before.Title}, {"servingsUnit", c.ServingsUnit, before.ServingsUnit}, {"notes", c.Notes, before.Notes}} {
		if f.to != nil && *f.to != f.from {
			value := strings.TrimSpace(*f.to)
			if f.name == "title" && value == "" {
				return nil, invalid("a recipe needs a title")
			}
			fields[f.name] = value
		}
	}
	for _, f := range []struct {
		name string
		to   *float64
		from float64
	}{{"servings", c.Servings, before.Servings}, {"prepMinutes", c.PrepMinutes, before.PrepMinutes}, {"cookMinutes", c.CookMinutes, before.CookMinutes}} {
		if f.to == nil || *f.to == f.from {
			continue
		}
		if *f.to < 0 {
			return nil, invalid("%s can't be negative", f.name)
		}
		fields[f.name] = *f.to
		if *f.to == 0 {
			fields[f.name] = nil
		}
	}
	var ops []Op
	if len(fields) > 0 {
		ops = append(ops, Op{Type: "recipe", ID: before.ID, Scope: before.scope, Fields: encode(fields)})
	}
	if c.Tags != nil {
		ops = append(ops, changeTags(before, *c.Tags)...)
	}
	for _, part := range []struct {
		typ    string
		before []Line
		after  *[]LineChange
	}{{"ingredient", before.Ingredients, c.Ingredients}, {"step", before.Steps, c.Steps}} {
		if part.after == nil {
			continue
		}
		more, err := changeLines(before, part.typ, part.before, *part.after)
		if err != nil {
			return nil, err
		}
		ops = append(ops, more...)
	}
	return ops, nil
}

func changeLines(r Recipe, typ string, before []Line, after []LineChange) ([]Op, error) {
	if len(before) > 0 && len(after) == 0 {
		return nil, invalid("this would remove every %s", typ)
	}
	left := map[string]Line{}
	for _, l := range before {
		left[l.ID] = l
	}
	// Those that stay in order keep their positions, unless something comes in between.
	rows := make([]Line, len(after))
	inOrder := true
	for i, l := range after {
		if l.ID != "" {
			row, ok := left[l.ID]
			if !ok {
				return nil, invalid("the recipe has no %s %q, or it's there twice. Leave out the id of a new one", typ, l.ID)
			}
			delete(left, l.ID)
			rows[i] = row
		}
		inOrder = inOrder && l.ID != "" && (i == 0 || rows[i-1].position < rows[i].position)
	}
	var ops []Op
	add := func(id string, fields map[string]any) {
		if len(fields) > 0 {
			ops = append(ops, Op{Type: typ, ID: id, Scope: r.scope, Fields: encode(fields)})
		}
	}
	for i, l := range after {
		row, fields := rows[i], map[string]any{}
		if l.Text != row.Text || l.ID == "" {
			// People edit these as text with one line for each.
			text := oneLine(l.Text)
			if text == "" {
				return nil, invalid("%s %d has no text", typ, i+1)
			}
			fields["text"] = text
		}
		if l.Heading != row.Heading {
			fields["heading"] = l.Heading
		}
		if typ == "ingredient" {
			if len(fields) > 0 && l.ID != "" {
				// These say what the old text did. The app reads the new one.
				for name, none := range map[string]any{"quantity": nil, "quantityMax": nil, "unit": "", "name": "", "note": ""} {
					fields[name] = none
				}
			}
			preparation := row.Preparation
			if l.Preparation != nil {
				preparation = oneLine(*l.Preparation)
			}
			if l.Heading {
				preparation = ""
			}
			if preparation != row.Preparation {
				fields["preparation"] = preparation
			}
		} else if l.Preparation != nil && *l.Preparation != "" {
			return nil, invalid("only ingredients have a preparation")
		}
		if !inOrder && (l.ID == "" || row.position != float64(i)) {
			fields["position"] = i
		}
		if l.ID == "" {
			l.ID = newID()
			fields["recipe"] = r.ID
		}
		add(l.ID, fields)
	}
	for _, l := range before {
		if _, gone := left[l.ID]; gone {
			add(l.ID, map[string]any{schema.DeletedField: true})
		}
	}
	return ops, nil
}

func changeTags(r Recipe, names []string) []Op {
	wanted := map[string]string{}
	var order []string
	for _, n := range names {
		n = oneLine(n)
		key := strings.ToLower(n) // tags that differ only in case are the same
		if _, ok := wanted[key]; !ok && n != "" {
			wanted[key] = n
			order = append(order, key)
		}
	}
	var ops []Op
	for _, t := range r.tags {
		key := strings.ToLower(text(t, "name"))
		name, ok := wanted[key]
		delete(wanted, key)
		if !ok {
			ops = append(ops, Op{Type: "recipeTag", ID: t.ID, Scope: r.scope, Fields: encode(map[string]any{schema.DeletedField: true})})
		} else if name != text(t, "name") {
			ops = append(ops, Op{Type: "recipeTag", ID: t.ID, Scope: r.scope, Fields: encode(map[string]any{"name": name})})
		}
	}
	for _, key := range order {
		if name, ok := wanted[key]; ok {
			ops = append(ops, Op{Type: "recipeTag", ID: newID(), Scope: r.scope, Fields: encode(map[string]any{"recipe": r.ID, "name": name})})
		}
	}
	return ops
}

func (s *Store) changeSubrecipes(ctx context.Context, tx *sql.Tx, userID string, r Recipe, after []SubrecipeChange) ([]Op, error) {
	left := slices.Clone(r.Subrecipes)
	var ops []Op
	var added, seen []string
	for i, c := range after {
		if slices.Contains(seen, c.Recipe) {
			return nil, invalid("subrecipe %q is there twice. Use batches to make more of it", c.Recipe)
		}
		seen = append(seen, c.Recipe)
		if c.Batches != nil && *c.Batches <= 0 {
			return nil, invalid("batches has to be more than 0")
		}
		fields := map[string]any{}
		var row Subrecipe
		if at := slices.IndexFunc(left, func(s Subrecipe) bool { return s.Recipe == c.Recipe }); at >= 0 {
			row = left[at]
			left = slices.Delete(left, at, at+1)
		} else {
			title, err := visibleRecipe(ctx, tx, userID, c.Recipe)
			if err != nil {
				return nil, err
			}
			row = Subrecipe{id: newID(), position: -1, Batches: 1}
			fields["recipe"], fields["uses"], fields["title"] = r.ID, c.Recipe, title
			added = append(added, c.Recipe)
		}
		if c.Batches != nil && *c.Batches != row.Batches {
			fields["batches"] = *c.Batches
		}
		if row.position != float64(i) {
			fields["position"] = i
		}
		if len(fields) > 0 {
			ops = append(ops, Op{Type: "subrecipe", ID: row.id, Scope: r.scope, Fields: encode(fields)})
		}
	}
	for _, s := range left {
		ops = append(ops, Op{Type: "subrecipe", ID: s.id, Scope: r.scope, Fields: encode(map[string]any{schema.DeletedField: true})})
	}
	return ops, notMadeWith(ctx, tx, r.ID, added)
}

// visibleRecipe returns the title of a recipe, if the user can see it.
func visibleRecipe(ctx context.Context, tx *sql.Tx, userID, id string) (title string, err error) {
	err = tx.QueryRowContext(ctx, `SELECT coalesce(fields ->> 'title', '') FROM entities
		WHERE type = 'recipe' AND NOT deleted AND id = ? AND scope_id IN (SELECT scope_id FROM access WHERE user_id = ?)`, id, userID).Scan(&title)
	if errors.Is(err, sql.ErrNoRows) {
		return "", invalid("there's no recipe %q to use as a subrecipe, or the user can't see it", id)
	}
	return title, err
}

// notMadeWith makes sure that none of the parts is made with the recipe, or is
// the recipe.
func notMadeWith(ctx context.Context, tx *sql.Tx, recipe string, parts []string) error {
	seen := map[string]bool{}
	for next := parts; len(next) > 0; {
		if slices.Contains(next, recipe) {
			return invalid("a recipe can't be made with itself, not through other recipes either")
		}
		marks, args := placeholders(next)
		found, err := collect(ctx, tx, scanEntity, recipeParts+marks+`)`, args...)
		if err != nil {
			return err
		}
		next = nil
		for _, e := range found {
			if uses := text(e, "uses"); e.Type == "subrecipe" && !isTrue(e.Fields[schema.DeletedField]) && uses != "" && !seen[uses] {
				seen[uses] = true
				next = append(next, uses)
			}
		}
	}
	return nil
}

// SetPreparations says how to prepare some of a recipe's ingredients, and
// leaves everything else as it is.
func (s *Store) SetPreparations(ctx context.Context, userID, recipeID string, all []Preparation) (affected []string, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) error {
		recipe, err := s.recipeToChange(ctx, tx, userID, recipeID)
		if err != nil {
			return err
		}
		var ops []Op
		for _, p := range all {
			i := slices.IndexFunc(recipe.Ingredients, func(l Line) bool { return l.ID == p.Ingredient })
			if i < 0 || recipe.Ingredients[i].Heading {
				return invalid("%q isn't one of the recipe's ingredients", p.Ingredient)
			}
			if text := oneLine(p.Preparation); text != recipe.Ingredients[i].Preparation {
				ops = append(ops, Op{Type: "ingredient", ID: p.Ingredient, Scope: recipe.scope, Fields: encode(map[string]any{"preparation": text})})
			}
		}
		affected, err = s.edit(ctx, tx, userID, ops)
		return err
	})
	return affected, err
}

// IngredientUse is something that recipes use, under one name.
type IngredientUse struct {
	Name    string `json:"name"`
	Recipes int    `json:"recipes"`
	// Category is the one that people chose. Without it, the app guesses.
	Category string `json:"category,omitempty"`
}

// Named is something with an id.
type Named struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// Categories are the keys of those that come with the app, as in
// web/src/guess.ts, and "other".
var Categories = []string{"produce", "bakery", "dairy", "meat", "frozen", "pantry", "baking", "snacks", "drinks", "cleaning", "care", "baby", "pets", "other"}

// IngredientList is what there is to know about the ingredients of all recipes.
type IngredientList struct {
	Ingredients []IngredientUse `json:"ingredients"`
	// Categories that can be chosen, with those that people added to their lists.
	Categories []string `json:"categories"`
	// Households whose choices the user may change.
	Households []Named `json:"households"`
}

// Ingredients lists what all recipes that the user can see are made of, the
// most used first.
func (s *Store) Ingredients(ctx context.Context, userID string) (IngredientList, error) {
	out := IngredientList{Ingredients: []IngredientUse{}, Categories: slices.Clone(Categories)}
	err := s.tx(ctx, func(tx *sql.Tx) (err error) {
		if out.Households, err = households(ctx, tx, userID); err != nil {
			return err
		}
		own, err := addedCategories(ctx, tx, userID)
		if err != nil {
			return err
		}
		out.Categories = append(out.Categories, own...)
		chosen, err := collect(ctx, tx, scanEntity, visible+`e.type = 'ingredientCategory' ORDER BY e.fields ->> 'at', e.id DESC`, userID)
		if err != nil {
			return err
		}
		categories := map[string]string{}
		for _, c := range chosen { // the latest choice counts
			name := text(c, "name")
			category := cmp.Or(text(c, "category"), text(c, "categoryName"))
			categories[sameName(name)] = category
			// Earlier versions could suggest a whole line as a category key.
			if parsed := ingredientName(name); parsed != "" {
				categories[sameName(parsed)] = category
			}
		}
		rows, err := tx.QueryContext(ctx, `
			SELECT coalesce(e.fields ->> 'name', ''), coalesce(e.fields ->> 'text', ''), e.fields ->> 'recipe'
			FROM entities e
			WHERE e.scope_id IN (SELECT scope_id FROM access WHERE user_id = ?)
			  AND e.type = 'ingredient' AND NOT e.deleted AND NOT coalesce(e.fields ->> 'heading', 0)
			  AND e.fields ->> 'recipe' IS NOT NULL
			ORDER BY e.fields ->> 'recipe', e.id`, userID)
		if err != nil {
			return err
		}
		defer rows.Close()
		at := map[string]int{}
		// Different lines in the same recipe can name the same ingredient.
		last := map[string]string{}
		for rows.Next() {
			var name, line, recipe string
			if err := rows.Scan(&name, &line, &recipe); err != nil {
				return err
			}
			if name == "" {
				name = ingredientName(line)
			}
			key := sameName(name)
			if key == "" || last[key] == recipe {
				continue
			}
			last[key] = recipe
			if i, ok := at[key]; ok {
				out.Ingredients[i].Recipes++
			} else {
				at[key] = len(out.Ingredients)
				out.Ingredients = append(out.Ingredients, IngredientUse{Name: name, Recipes: 1, Category: categories[key]})
			}
		}
		if err := rows.Err(); err != nil {
			return err
		}
		slices.SortFunc(out.Ingredients, func(a, b IngredientUse) int {
			return cmp.Or(cmp.Compare(b.Recipes, a.Recipes), cmp.Compare(a.Name, b.Name))
		})
		return nil
	})
	return out, err
}

const visible = `SELECT e.id, e.type, e.scope_id, e.seq, e.fields, e.stamps FROM entities e
	WHERE e.scope_id IN (SELECT scope_id FROM access WHERE user_id = ?) AND NOT e.deleted AND `

func households(ctx context.Context, tx *sql.Tx, userID string) ([]Named, error) {
	return collect(ctx, tx, func(r *sql.Rows, h *Named) error { return r.Scan(&h.ID, &h.Name) }, `
		SELECT e.id, coalesce(e.fields ->> 'name', '') FROM entities e
		WHERE e.type = 'household' AND e.id IN (SELECT scope_id FROM access WHERE user_id = ? AND role >= ?) ORDER BY 2, 1`, userID, Editor)
}

// addedCategories are the names of the categories that people added to their lists.
func addedCategories(ctx context.Context, tx *sql.Tx, userID string) ([]string, error) {
	return collect(ctx, tx, scanString, `
		SELECT DISTINCT e.fields ->> 'name' FROM entities e
		WHERE e.scope_id IN (SELECT scope_id FROM access WHERE user_id = ?) AND NOT e.deleted AND e.type = 'category'
		  AND e.id NOT LIKE e.scope_id || '-c-%' AND coalesce(e.fields ->> 'name', '') <> '' AND NOT coalesce(e.fields ->> 'hidden', 0)
		ORDER BY 1`, userID)
}

// CategoryChoice says where an ingredient goes on shopping lists. Without a
// category, the app guesses.
type CategoryChoice struct {
	Name     string `json:"name"`
	Category string `json:"category"`
}

// ChooseCategories chooses for everyone in a household, or for the user alone
// if they're in none. Without a household it's the only one they have.
func (s *Store) ChooseCategories(ctx context.Context, userID, household string, choices []CategoryChoice) (affected []string, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) error {
		scope, start, err := s.placeForChoices(ctx, tx, userID, household)
		if err != nil {
			return err
		}
		own, err := addedCategories(ctx, tx, userID)
		if err != nil {
			return err
		}
		ops := start
		for _, c := range choices {
			name := strings.TrimSpace(c.Name)
			if name == "" {
				return invalid("an ingredient has no name")
			}
			fields := map[string]any{"name": name, "category": "", "categoryName": ""}
			if slices.Contains(Categories, c.Category) {
				fields["category"] = c.Category
			} else if slices.Contains(own, c.Category) {
				fields["categoryName"] = c.Category
			} else if c.Category != "" {
				return invalid("there's no category %q", c.Category)
			}
			id := scope + "-g-" + hashName(sameName(name))
			known, err := collect(ctx, tx, scanEntity, `SELECT id, type, scope_id, seq, fields, stamps FROM entities WHERE id = ?`, id)
			if err != nil {
				return err
			}
			at := s.now().UnixMilli()
			for _, e := range known {
				s.clock.see(e)
				at = max(at, int64(number(e, "at"))+1)
				fields[schema.DeletedField] = false
			}
			fields["at"] = at
			ops = append(ops, Op{Type: "ingredientCategory", ID: id, Scope: scope, Fields: encode(fields)})
		}
		affected, err = s.edit(ctx, tx, userID, ops)
		return err
	})
	return affected, err
}

// placeForChoices returns the scope to keep choices in, and what makes it if there's none yet.
func (s *Store) placeForChoices(ctx context.Context, tx *sql.Tx, userID, household string) (string, []Op, error) {
	all, err := households(ctx, tx, userID)
	if err != nil {
		return "", nil, err
	}
	if household != "" {
		if !slices.ContainsFunc(all, func(h Named) bool { return h.ID == household }) {
			return "", nil, invalid("there's no household %q that the user may change", household)
		}
		return household, nil, nil
	}
	switch len(all) {
	case 0:
	case 1:
		return all[0].ID, nil, nil
	default:
		return "", nil, invalid("the user has several households, so say which one")
	}
	own, err := collect(ctx, tx, scanEntity, visible+`e.type = 'tastes' ORDER BY e.id LIMIT 1`, userID)
	if err != nil {
		return "", nil, err
	}
	if len(own) > 0 {
		return own[0].ID, nil, nil
	}
	id := newID()
	return id, []Op{{Type: "tastes", ID: id, Scope: id, Create: true, Fields: encode(map[string]any{"name": "Only me"})}}, nil
}

// edit makes changes on the user's behalf: all of them, or none if one isn't
// allowed. The clock must have seen the entities. It returns who should sync.
func (s *Store) edit(ctx context.Context, tx *sql.Tx, userID string, ops []Op) ([]string, error) {
	var affected []string
	touched := map[string]bool{}
	for _, op := range ops {
		typ, _ := schema.Lookup(op.Type)
		if err := typ.Validate(op.Fields); err != nil {
			return nil, invalid("%v", err)
		}
		op.Stamp = s.clock.next(s.now())
		rejection, changed, err := s.apply(ctx, tx, userID, op, &affected)
		switch {
		case err != nil:
			return nil, err
		case rejection == RejectedForbidden:
			return nil, ErrForbidden
		case rejection != Accepted:
			return nil, invalid("%s %s: %s", op.Type, op.ID, rejection)
		}
		if changed {
			touched[op.Scope] = true
		}
	}
	for scope := range touched {
		users, err := usersWithAccess(ctx, tx, scope)
		if err != nil {
			return nil, err
		}
		affected = append(affected, users...)
	}
	return affected, nil
}

func placeholders(values []string) (marks string, args []any) {
	for _, v := range values {
		args = append(args, v)
	}
	return strings.TrimSuffix(strings.Repeat("?,", len(values)), ","), args
}

func encode(fields map[string]any) map[string]json.RawMessage {
	out := make(map[string]json.RawMessage, len(fields))
	for name, v := range fields {
		out[name], _ = json.Marshal(v) // plain values always work
	}
	return out
}

func text(e Entity, field string) (s string) {
	json.Unmarshal(e.Fields[field], &s) // missing or null is ""
	return s
}

func number(e Entity, field string) (n float64) {
	json.Unmarshal(e.Fields[field], &n)
	return n
}

func oneLine(s string) string { return strings.Join(strings.Fields(s), " ") }

// sameName and hashName are those of web/src/lists.ts, which ids are made with.
func sameName(name string) string { return strings.ToLower(oneLine(name)) }

func hashName(name string) string {
	a, b := uint32(0xdeadbeef), uint32(0x41c6ce57)
	for _, c := range utf16.Encode([]rune(name)) {
		a = (a ^ uint32(c)) * 2654435761
		b = (b ^ uint32(c)) * 1597334677
	}
	a = (a^a>>16)*2246822507 ^ (b^b>>13)*3266489909
	b = (b^b>>16)*2246822507 ^ (a^a>>13)*3266489909
	return strconv.FormatUint(uint64(b&2097151)<<32+uint64(a), 36)
}
