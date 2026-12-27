package store

import (
	"encoding/json"
	"strings"
	"testing"
)

// from makes an edit by another device, that says what it started from.
func (f *fixture) from(device, was string, op Op) Op {
	f.Helper()
	f.must(json.Unmarshal([]byte(was), &op.Was))
	op.Stamp = strings.Replace(op.Stamp, "testtest", device, 1)
	return op
}

func (d *device) overwritten() (out []Entity) {
	for _, e := range d.entities {
		if e.Type == "overwritten" {
			out = append(out, e)
		}
	}
	return out
}

func TestOverwrittenIsKeptForEveryone(t *testing.T) {
	f := newFixture(t)
	anna, bert := f.cook(), f.user("bert")
	f.join(anna, bert, bookID, Editor)
	mine := f.from("annaanna", `{"text":"1 onion"}`, f.op("ingredient", bookID, onionID, `{"text":"2 onion","quantity":2,"name":"onion"}`))
	bert.push(f.from("bertbert", `{"text":"1 onion"}`, f.op("ingredient", bookID, onionID, `{"text":"3 onion","quantity":3,"name":"onion"}`)))
	anna.push(mine)
	anna.push(mine) // the first answer got lost
	bert.sync()
	for _, d := range []*device{anna, bert} {
		d.wantField(onionID, "text", `"3 onion"`)
		d.wantField(onionID, "quantity", `3`)
		found := d.overwritten()
		if len(found) != 1 {
			t.Fatalf("kept %d, want 1", len(found))
		}
		for name, want := range map[string]string{"about": stewID, "entity": onionID, "kind": "ingredient", "field": "text", "value": "2 onion"} {
			if got := text(found[0], name); got != want {
				t.Errorf("%s is %q, want %q", name, got, want)
			}
		}
	}
}

func TestAddingCountsOnce(t *testing.T) {
	f := newFixture(t)
	anna := f.user("anna")
	const list, item = "list-list-1", "item-item-1"
	anna.push(f.op("list", list, list, `{"name":"Food"}`), f.op("listItem", list, item, `{"name":"Potatis","quantity":"500 g"}`))
	add := func(device, sum, added string) Op {
		op := f.from(device, `{"quantity":"500 g"}`, f.op("listItem", list, item, `{"quantity":"`+sum+`"}`))
		op.Add = encode(map[string]any{"quantity": added})
		return op
	}
	a, b := add("phoneaaa", "800 g", "300 g"), add("phonebbb", "1500 g", "1000 g")
	anna.push(a, b)
	anna.push(a, b)
	anna.wantField(item, "quantity", `"1800 g"`)
	if n := len(anna.overwritten()); n != 0 {
		t.Errorf("kept %d", n)
	}
	b.Stamp, b.Was = a.Stamp[:16]+"-phoneccc", encode(map[string]any{"quantity": 3})
	anna.wantRejected(RejectedInvalid, b)
}

func TestOfflineEditMeetsAgents(t *testing.T) {
	f := newFixture(t)
	anna := f.cook()
	offline := f.from("annaanna", `{"text":"1 onion"}`, f.op("ingredient", bookID, onionID, `{"text":"2 onion"}`))
	before := f.recipe(anna)
	_, _, err := f.UpdateRecipe(f.Context(), anna.user, RecipeChange{ID: stewID, Version: before.Version, Ingredients: ptr([]LineChange{
		{ID: onionID, Text: "1 onion, chopped"}, {ID: saltID, Text: "salt"},
	})})
	f.must(err)
	anna.push(offline)
	if found := anna.overwritten(); len(found) != 1 || text(found[0], "value") != "2 onion" {
		t.Errorf("the offline edit is gone: %v", found)
	}
}

func TestEqualAdditionsCountOnceEach(t *testing.T) {
	f := newFixture(t)
	d := f.user("cook")
	const list, item = "list-list-1", "item-item-1"
	d.push(f.op("list", list, list, `{"name":"Groceries"}`), f.op("listItem", list, item, `{"name":"Potatis","quantity":"500 g"}`))
	add := func(device string) Op {
		o := f.from(device, `{"quantity":"500 g"}`, f.op("listItem", list, item, `{"quantity":"800 g"}`))
		o.Add = encode(map[string]any{"quantity": "300 g"})
		return o
	}
	a, b := add("phoneaaa"), add("phonebbb")
	d.push(a, b)
	d.wantField(item, "quantity", `"1100 g"`)
	d.push(b, a)
	d.wantField(item, "quantity", `"1100 g"`)
}
