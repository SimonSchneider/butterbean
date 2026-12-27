package store

import (
	"encoding/json"
	"os"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/simonschneider/butterbean/internal/schema"
)

func TestMerge(t *testing.T) {
	raw, err := os.ReadFile("../../testdata/merge.json")
	if err != nil {
		t.Fatal(err)
	}
	type write struct {
		Stamp  string
		Fields map[string]json.RawMessage
	}
	var cases []struct {
		Name   string
		Fields map[string]json.RawMessage
		Stamps map[string]string
		Writes []write
		Want   map[string]json.RawMessage
	}
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			forward := slices.Clone(c.Writes)
			backward := slices.Clone(c.Writes)
			slices.Reverse(backward)
			// Arrival order must not matter, nor must a retry.
			for _, order := range [][]write{forward, backward, append(slices.Clone(backward), forward...)} {
				fields, stamps := map[string]json.RawMessage{}, map[string]string{}
				item, _ := schema.Lookup("listItem")
				for k, v := range c.Fields {
					fields[k], stamps[k] = v, c.Stamps[k]
				}
				for _, w := range order {
					merge(item, &Entity{Fields: fields, Stamps: stamps}, Op{Fields: w.Fields, Stamp: w.Stamp})
				}
				if !reflect.DeepEqual(fields, c.Want) {
					t.Fatalf("got %s, want %s", mustJSON(fields), mustJSON(c.Want))
				}
			}
		})
	}
}

func TestConflicts(t *testing.T) {
	raw, err := os.ReadFile("../../testdata/conflicts.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name   string
		Type   string
		Fields map[string]json.RawMessage
		Edits  []Op
		Want   map[string]any
		Lost   map[string]any // by field
	}
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			typ, ok := schema.Lookup(c.Type)
			if !ok {
				t.Fatal("no such type")
			}
			e := Entity{Fields: c.Fields, Stamps: map[string]string{}}
			for name := range c.Fields {
				e.Stamps[name] = "0190000000000000-original"
			}
			lost := map[string]any{}
			for _, op := range c.Edits {
				_, gone := merge(typ, &e, op)
				for _, l := range gone {
					lost[l.field] = l.value
				}
			}
			var got map[string]any
			if err := json.Unmarshal([]byte(mustJSON(e.Fields)), &got); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got, c.Want) {
				t.Errorf("got %s, want %s", mustJSON(got), mustJSON(c.Want))
			}
			if len(lost)+len(c.Lost) > 0 && !reflect.DeepEqual(lost, c.Lost) {
				t.Errorf("lost %s, want %s", mustJSON(lost), mustJSON(c.Lost))
			}
		})
	}
}

func TestClockIncreasesWhenTimeDoesNot(t *testing.T) {
	var c clock
	now := time.UnixMilli(1_700_000_000_000)
	a, b, back := c.next(now), c.next(now), c.next(now.Add(-time.Hour))
	if !(a < b && b < back) {
		t.Fatal("stamps out of order:", a, b, back)
	}
	if !stampPattern.MatchString(a) || !stampTime(a).Equal(now) {
		t.Fatal("bad stamp", a)
	}
}

func mustJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return string(b)
}
