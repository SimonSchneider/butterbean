package store

import (
	"encoding/json"
	"os"
	"reflect"
	"slices"
	"testing"
	"time"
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
				for k, v := range c.Fields {
					fields[k], stamps[k] = v, c.Stamps[k]
				}
				for _, w := range order {
					merge(fields, stamps, w.Fields, w.Stamp)
				}
				if !reflect.DeepEqual(fields, c.Want) {
					t.Fatalf("got %s, want %s", mustJSON(fields), mustJSON(c.Want))
				}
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
