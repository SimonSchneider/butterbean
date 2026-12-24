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

// Field is one independently merged value.
type Field struct {
	Name string
	Kind Kind
	Max  int // longest string in UTF-16 units, 0 means 500
}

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
		{Name: "name", Kind: String, Max: 200},
		{Name: "checked", Kind: Bool},
		{Name: "createdAt", Kind: Number},
		{Name: "quantity", Kind: String, Max: 100}, // as people write it: "2", "500 g"
		{Name: "note", Kind: String},
	}},

	// The types below are in a list's scope too. web/src/lists.ts reads and
	// writes them, and explains how they fit together.

	// A place to buy things. The app calls it a store.
	{Name: "shop", Fields: []Field{
		{Name: "name", Kind: String, Max: 100},
		{Name: "chain", Kind: String, Max: 50}, // "hemkop", "coop", "lidl", "ica" or ""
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
		{Name: "category", Kind: Ref}, // null means guess from the name
		{Name: "boughtAt", Kind: Number},
	}},
	// Says that a product is bought in a shop. Without any, it's bought anywhere.
	{Name: "productShop", Fields: []Field{
		{Name: "product", Kind: Ref},
		{Name: "shop", Kind: Ref},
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
		if n := len(utf16.Encode([]rune(s))); n > f.MaxLength() {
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
