// Package schema declares every synced entity type.
//
// This is the only place a type is declared. The server validates writes
// against it, and `make generate` turns it into web/src/schema.gen.ts for the
// web app. See docs/adding-an-entity.md.
package schema

import (
	"bytes"
	"encoding/json"
	"fmt"
	"unicode/utf16"
)

// Kind is the type of a field's value. Every field may also be null, which
// means "back to the default".
type Kind string

const (
	String Kind = "string" // default ""
	Number Kind = "number" // default null
	Bool   Kind = "bool"   // default false
	Ref    Kind = "ref"    // id of another entity, default null
)

// DeletedField is implicit on every type. Deleting is an ordinary field write,
// so it is resolved like any other edit.
const DeletedField = "deleted"

// HouseholdType is the one root type that other scopes can be shared with.
const HouseholdType = "household"

const defaultMaxLength = 500

// Length is how long a string is for the web app, in UTF-16 units.
func Length(s string) int { return len(utf16.Encode([]rune(s))) }

// Field is one independently merged value.
type Field struct {
	Name string
	Kind Kind
	Max  int // longest string in UTF-16 units, 0 means 500
	// Merge is what happens if two people change the value without knowing of
	// each other's change. By default the last one wins, and that's all.
	Merge Merge
	// From names the field that this one is worked out from. The two are always
	// written together. If the other is merged into something new, this one is
	// cleared, and the app works it out again.
	From string
}

// Merge is a way to combine two changes to one value. When that's not
// possible, the last write wins, and the other one is kept as an "overwritten".
type Merge string

const (
	Words   Merge = "words"   // a line of text: changes to different words are combined
	Prose   Merge = "prose"   // longer text: what both add in the same place is kept too
	Amounts Merge = "amounts" // what was added or taken away is, see web/src/quantities.ts
	Keep    Merge = "keep"    // can't be combined
)

// MaxLength is the longest string the field accepts.
func (f Field) MaxLength() int {
	if f.Max == 0 {
		return defaultMaxLength
	}
	return f.Max
}

// Type is a synced entity type.
//
// Entities live in a scope, the unit of sharing. A Root type creates its own
// scope: a list is the root of the scope holding the list's items. All other
// entities belong to the scope named when they are created, and never move.
type Type struct {
	Name   string
	Root   bool
	Fields []Field
	// PartOf names the field with the entity that this is a line of. If someone
	// deletes a line that someone else changes, the change is kept as an
	// "overwritten".
	PartOf string
}

// Types lists every synced type. Fields and types may be added freely, but
// never renamed, removed or given another kind: devices can hold old edits.
var Types = []Type{
	{Name: HouseholdType, Root: true, Fields: []Field{
		{Name: "name", Kind: String, Max: 100},
	}},
	{Name: "list", Root: true, Fields: []Field{
		{Name: "name", Kind: String, Max: 100},
	}},
	{Name: "listItem", Fields: []Field{
		{Name: "name", Kind: String, Max: 200, Merge: Words},
		{Name: "checked", Kind: Bool},
		{Name: "createdAt", Kind: Number},
		{Name: "quantity", Kind: String, Max: 100, Merge: Amounts}, // as people write it: "2", "500 g"
		{Name: "note", Kind: String, Merge: Words},
		{Name: "forRecipes", Kind: Bool}, // it's only there because of its itemParts, and nobody added it by hand
		{Name: "anywhere", Kind: Bool},   // it's not for the stores that its product has
		// The offer that people chose to buy it on, as it was then: offers
		// themselves aren't synced. Written together, and "" without one.
		{Name: "offerDeal", Kind: String, Max: 200}, // "2 för 89 kr"
		{Name: "offerName", Kind: String, Max: 200}, // what the store calls it
		{Name: "offerTo", Kind: String, Max: 10},    // its last day, or "" if the store doesn't say
		{Name: "offerMember", Kind: Bool},
		{Name: "offerShop", Kind: Ref},
	}},
	// Says that an item is for a recipe. Its id is made of both of theirs. The
	// recipe is in another scope, which not everyone who sees the list may see,
	// so its title is kept here too.
	{Name: "itemRecipe", Fields: []Field{
		{Name: "item", Kind: Ref},
		{Name: "recipe", Kind: Ref},
		{Name: "title", Kind: String, Max: 200},
	}},
	// What one ingredient added to an item, so that it can be taken off again.
	{Name: "itemPart", Fields: []Field{
		{Name: "item", Kind: Ref},
		{Name: "source", Kind: Ref}, // the meal it was added for, or the recipe if that wasn't planned
		{Name: "ingredient", Kind: Ref},
		{Name: "recipe", Kind: Ref},            // whose ingredient it is, which may be a part of the one that's cooked
		{Name: "name", Kind: String, Max: 200}, // the product as added, before combining with other items
		{Name: "quantity", Kind: String, Max: 100},
		{Name: "note", Kind: String},
	}},

	// The types below are in a list's scope too. web/src/lists.ts reads and
	// writes them, and explains how they fit together.

	// A place to buy things. The app calls it a store.
	{Name: "shop", Fields: []Field{
		{Name: "name", Kind: String, Max: 100},
		{Name: "chain", Kind: String, Max: 50},  // "hemkop", "coop", "lidl", "ica" or ""
		{Name: "branch", Kind: String, Max: 50}, // which of the chain's stores, by the chain's id for it
		{Name: "position", Kind: Number},
	}},
	{Name: "category", Fields: []Field{
		{Name: "name", Kind: String, Max: 100}, // "" means the built-in name
		{Name: "position", Kind: Number},
		{Name: "hidden", Kind: Bool},
	}},
	// Where a category comes in one shop, if not in the list's usual order.
	{Name: "aisle", Fields: []Field{
		{Name: "shop", Kind: Ref},
		{Name: "category", Kind: Ref},
		{Name: "position", Kind: Number},
	}},
	// What a list remembers about everything of one name.
	{Name: "product", Fields: []Field{
		{Name: "name", Kind: String, Max: 200},
		{Name: "category", Kind: Ref},      // null means guess from the name
		{Name: "categoryAt", Kind: Number}, // when someone chose that, also if they chose to guess
		{Name: "boughtAt", Kind: Number},
		{Name: "sameAs", Kind: String, Max: 200}, // a name that says better what it is, if someone chose one
	}},
	// Says that a product is bought in a shop. Without any, it's bought anywhere.
	// So is an item that says so itself.
	{Name: "productShop", Fields: []Field{
		{Name: "product", Kind: Ref},
		{Name: "shop", Kind: Ref},
	}},

	// A recipe book, holding everything about its recipes.
	{Name: "book", Root: true, Fields: []Field{
		{Name: "name", Kind: String, Max: 100},
	}},
	{Name: "recipe", Fields: []Field{
		{Name: "title", Kind: String, Max: 200, Merge: Words},
		{Name: "servings", Kind: Number, Merge: Keep},
		{Name: "servingsUnit", Kind: String, Max: 100, Merge: Keep}, // what servings counts, such as "buns"; "" means servings
		{Name: "prepMinutes", Kind: Number, Merge: Keep},
		{Name: "cookMinutes", Kind: Number, Merge: Keep},
		{Name: "notes", Kind: String, Max: 10000, Merge: Prose},
		{Name: "nutrition", Kind: String, Max: 2000}, // as stated by the source
		{Name: "sourceName", Kind: String, Max: 200},
		{Name: "sourceUrl", Kind: String, Max: 2000},
		{Name: "photoUrl", Kind: String, Max: 2000}, // where the source has its photo
		{Name: "photo", Kind: String, Max: 64},      // id of our own copy, see docs/architecture.md
		{Name: "importId", Kind: String, Max: 100},  // recognizes a recipe that is imported again
		{Name: "createdAt", Kind: Number},
	}},
	// One line of a recipe's ingredients. The text is what people write and
	// see. The rest is worked out from it by web/src/recipes/ingredient.ts and
	// always written together with it. The server can't do that, so when it
	// changes the text it clears them, and the app reads the text instead.
	{Name: "ingredient", PartOf: "recipe", Fields: []Field{
		{Name: "recipe", Kind: Ref},
		{Name: "position", Kind: Number},
		{Name: "text", Kind: String, Max: 500, Merge: Words},
		{Name: "heading", Kind: Bool}, // names the group of ingredients that follows
		{Name: "quantity", Kind: Number, From: "text"},
		{Name: "quantityMax", Kind: Number, From: "text"}, // the end of a range such as 2-3
		{Name: "unit", Kind: String, Max: 20, From: "text"},
		{Name: "name", Kind: String, Max: 200, From: "text"},
		{Name: "note", Kind: String, Max: 500, From: "text"},
		{Name: "preparation", Kind: String, Max: 200, Merge: Words}, // what to do with it before cooking, "finely chopped", if the text doesn't say
	}},
	{Name: "step", PartOf: "recipe", Fields: []Field{
		{Name: "recipe", Kind: Ref},
		{Name: "position", Kind: Number},
		{Name: "text", Kind: String, Max: 5000, Merge: Words},
		{Name: "heading", Kind: Bool},
	}},
	// Another recipe that a recipe uses as one of its parts, such as the pastry
	// of a pie. web/src/recipes/subrecipes.ts puts the two together. It may be
	// in a book that not everyone sees, so the title is copied.
	{Name: "subrecipe", Fields: []Field{
		{Name: "recipe", Kind: Ref},
		{Name: "uses", Kind: Ref},
		{Name: "title", Kind: String, Max: 200},
		{Name: "batches", Kind: Number}, // how often to make it for the recipe as written, null means once
		{Name: "position", Kind: Number},
	}},
	{Name: "recipeTag", Fields: []Field{
		{Name: "recipe", Kind: Ref},
		{Name: "name", Kind: String, Max: 50},
	}},
	// One person's opinion of a recipe. Its id is made of the recipe's and the
	// user's, so that nobody has two.
	{Name: "rating", Fields: []Field{
		{Name: "recipe", Kind: Ref},
		{Name: "user", Kind: String, Max: 64},
		{Name: "stars", Kind: Number}, // 1 to 5, null when taken back
	}},
	// What an ingredient usually costs, for estimating what recipes cost. Its
	// id is made of the name, so that a book has one price for each.
	{Name: "price", Fields: []Field{
		{Name: "name", Kind: String, Max: 200},
		{Name: "kronor", Kind: Number},
		{Name: "quantity", Kind: Number}, // how much one gets for it, such as 500 g
		{Name: "unit", Kind: String, Max: 20},
	}},

	// A meal plan: a calendar and a queue. web/src/plan.ts reads and writes
	// what's in it. Recipes are in other scopes, which not everyone who sees
	// the plan may see, so their titles are kept here too.
	{Name: "plan", Root: true, Fields: []Field{
		{Name: "name", Kind: String, Max: 100},
	}},
	// Something to eat on a day. Those of past days are the record of what
	// was cooked.
	{Name: "meal", Fields: []Field{
		{Name: "date", Kind: String, Max: 10}, // "2026-12-24", the same day in every time zone
		{Name: "slot", Kind: String, Max: 20}, // "breakfast", "lunch", "dinner", "snack" or ""
		{Name: "recipe", Kind: Ref},           // null for the likes of "Leftovers"
		{Name: "title", Kind: String, Max: 200, Merge: Words},
		{Name: "servings", Kind: Number, Merge: Keep}, // null means as many as the recipe makes
		{Name: "note", Kind: String, Merge: Prose},
		{Name: "createdAt", Kind: Number},
		{Name: "shoppedAt", Kind: Number}, // when its ingredients went on a shopping list
	}},
	// A recipe to cook some time. Its id is made of the recipe's, so that a
	// recipe is in the queue once, whoever put it there.
	{Name: "queued", Fields: []Field{
		{Name: "recipe", Kind: Ref},
		{Name: "title", Kind: String, Max: 200},
		{Name: "addedAt", Kind: Number},
	}},
	// What a person answered when the plan suggested a recipe. Its id is made
	// of the user's and the recipe's. web/src/suggest.ts explains the use.
	{Name: "swipe", Fields: []Field{
		{Name: "recipe", Kind: Ref},
		{Name: "user", Kind: String, Max: 64},
		{Name: "yes", Kind: Number},    // how many times, ever
		{Name: "no", Kind: Number},     // how many times, ever
		{Name: "passes", Kind: Number}, // how many times no since the last yes
		{Name: "at", Kind: Number},     // when they answered last
	}},
	// A book or a tag whose recipes the plan never suggests. Its id is made of
	// which one it is.
	{Name: "leftOut", Fields: []Field{
		{Name: "book", Kind: Ref},
		{Name: "tag", Kind: String, Max: 50}, // in lower case, or "" for a book
	}},

	// Holds the rules below that apply to one person only. Nobody shares it.
	{Name: "tastes", Root: true, Fields: []Field{
		{Name: "name", Kind: String, Max: 100},
	}},
	// An ingredient that's always skipped or replaced, for everyone in the
	// household it's in, or for one person. Its id is made of the ingredient's
	// name. web/src/recipes/rules.ts explains the use.
	{Name: "ingredientRule", Fields: []Field{
		{Name: "ingredient", Kind: String, Max: 200},  // "cilantro", or "1 chili" to convert amounts
		{Name: "replacement", Kind: String, Max: 200}, // "1 tsp sambal oelek", or "" to skip it
	}},
	// Something people have at home, so that they needn't buy it for a recipe.
	// There's no amount. It's in the same places as the rules above, and its id
	// is made of the name. web/src/recipes/home.ts explains the use.
	{Name: "atHome", Fields: []Field{
		{Name: "name", Kind: String, Max: 200},
		{Name: "always", Kind: Bool}, // a staple, such as flour, and not just what's there now
		{Name: "addedAt", Kind: Number},
	}},
	// An ingredient that people don't want suggested as something at home. It's
	// in the same places, and its id is made of the name and of always.
	{Name: "homeSkip", Fields: []Field{
		{Name: "name", Kind: String, Max: 200},
		{Name: "always", Kind: Bool}, // not as a staple, rather than not as what's there now
		{Name: "at", Kind: Number},
	}},
	// The category that everything of a name has on every list. It's in the same
	// places, and its id is made of the name. Lists have categories of their
	// own, so this says which one it is by what they have in common.
	// web/src/lists.ts explains the use.
	{Name: "ingredientCategory", Fields: []Field{
		{Name: "name", Kind: String, Max: 200},
		{Name: "category", Kind: String, Max: 20},      // key of a built-in one, or "other"
		{Name: "categoryName", Kind: String, Max: 100}, // or the name of one that people added. Without either, guess
		{Name: "at", Kind: Number},                     // when someone chose that
	}},

	// What someone wrote and someone else overwrote without having seen it, for
	// people to choose from. The server makes these, in the same scope.
	{Name: "overwritten", Fields: []Field{
		{Name: "about", Kind: Ref},                // what it shows with: a recipe, item or meal
		{Name: "entity", Kind: Ref},               // whose field it was, such as an ingredient
		{Name: "kind", Kind: String, Max: 50},     // the type of that
		{Name: "field", Kind: String, Max: 50},    // its name
		{Name: "value", Kind: String, Max: 10000}, // numbers too, as text
		{Name: "at", Kind: Number},
	}},
}

// Lookup finds a type by name.
func Lookup(name string) (Type, bool) {
	for _, t := range Types {
		if t.Name == name {
			return t, true
		}
	}
	return Type{}, false
}

// Validate checks a partial set of field values.
func (t Type) Validate(values map[string]json.RawMessage) error {
	if len(values) == 0 {
		return fmt.Errorf("%s: no fields", t.Name)
	}
	for name, raw := range values {
		f, ok := t.field(name)
		if !ok {
			return fmt.Errorf("%s: unknown field %q", t.Name, name)
		}
		if err := f.validate(raw); err != nil {
			return fmt.Errorf("%s.%s: %w", t.Name, name, err)
		}
	}
	return nil
}

// Field returns how a field is declared.
func (t Type) Field(name string) Field {
	f, _ := t.field(name)
	return f
}

func (t Type) field(name string) (Field, bool) {
	if name == DeletedField {
		return Field{Name: DeletedField, Kind: Bool}, true
	}
	for _, f := range t.Fields {
		if f.Name == name {
			return f, true
		}
	}
	return Field{}, false
}

func (f Field) validate(raw json.RawMessage) error {
	if len(raw) == 0 {
		return fmt.Errorf("missing value")
	}
	if bytes.Equal(raw, []byte("null")) {
		return nil
	}
	switch f.Kind {
	case String, Ref:
		var s string
		if err := json.Unmarshal(raw, &s); err != nil {
			return fmt.Errorf("want a string")
		}
		if n := Length(s); n > f.MaxLength() {
			return fmt.Errorf("too long: %d characters, at most %d", n, f.MaxLength())
		}
	case Number:
		var n float64
		if err := json.Unmarshal(raw, &n); err != nil {
			return fmt.Errorf("want a number")
		}
	case Bool:
		var b bool
		if err := json.Unmarshal(raw, &b); err != nil {
			return fmt.Errorf("want a boolean")
		}
	default:
		return fmt.Errorf("unhandled kind %q", f.Kind)
	}
	return nil
}
