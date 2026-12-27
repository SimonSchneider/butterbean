package store

import (
	"encoding/json"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/simonschneider/butterbean/internal/schema"
)

// A stamp says when a field was written: 12 hex digits of Unix milliseconds,
// 4 of a counter, a dash, and 8 characters identifying the device. Stamps sort
// as strings, so the later write has the greater stamp, and all devices agree
// on the winner. web/src/sync/clock.ts is the other implementation.
var stampPattern = regexp.MustCompile(`^[0-9a-f]{16}-[0-9a-z]{8}$`)

// maxClockSkew is how far ahead of the server a device's clock may run. A
// stamp from further ahead would win over every edit until that time came.
const maxClockSkew = time.Minute

func stampTime(stamp string) time.Time {
	ms, _ := strconv.ParseInt(stamp[:12], 16, 64)
	return time.UnixMilli(ms)
}

// clock hands out strictly increasing stamps for the server's own use.
type clock struct {
	mu   sync.Mutex
	last int64 // milliseconds << 16 | counter
}

func (c *clock) next(now time.Time) string {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.last = max(c.last+1, now.UnixMilli()<<16)
	return fmt.Sprintf("%016x-server00", c.last)
}

// see makes the next stamps greater than those of an entity. A device's clock
// may be ahead of the server's, and its edits shouldn't win over later ones.
func (c *clock) see(e Entity) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, stamp := range e.Stamps {
		if at, err := strconv.ParseInt(stamp[:16], 16, 64); err == nil {
			c.last = max(c.last, at)
		}
	}
}

// lost is a value that someone wrote and that didn't make it into an entity,
// although nobody who wrote another one had seen it.
type lost struct {
	field string
	value any
}

// merge applies an edit to an entity, field by field. It reports whether
// anything changed, and what was lost.
//
// An edit that says what the values were before is combined with what others
// did meanwhile, if the schema says how. Otherwise the last write wins.
// web/src/sync/merge.ts is the other implementation. testdata/merge.json and
// testdata/conflicts.json hold cases that both must agree on.
func merge(typ schema.Type, e *Entity, op Op) (changed bool, gone []lost) {
	set := func(name string, value json.RawMessage, stamp string) {
		if e.Stamps[name] == stamp && same(e.Fields[name], value) {
			return
		}
		e.Fields[name] = value
		e.Stamps[name] = stamp
		changed = true
	}
	wasDeleted, deletedAt := isTrue(e.Fields[schema.DeletedField]), e.Stamps[schema.DeletedField]
	_, deletes := op.Fields[schema.DeletedField]
	before := maps.Clone(e.Fields)

	for _, name := range slices.Sorted(maps.Keys(op.Fields)) {
		value, field := op.Fields[name], typ.Field(name)
		if _, together := op.Fields[field.From]; field.From != "" && together {
			continue
		}
		now, stamp := e.Fields[name], e.Stamps[name]
		was, knows := op.Was[name]
		later := op.Stamp > stamp
		// Equal totals can be two different purchases. Retries are deduplicated
		// by stamp before merging, while two absolute edits can still agree.
		delta := field.Merge == schema.Amounts && stamp != op.Stamp && (plain(op.Add[name]) != nil || plain(op.Take[name]) != nil)
		switch {
		case field.Merge == "" || !knows || stamp == "" || !delta && same(now, value):
			if later {
				set(name, value, op.Stamp)
			}
		case same(now, was):
			set(name, value, laterStamp(stamp, op.Stamp))
		default:
			if combined, ok := combine(field, was, now, value, op, later); ok {
				if !same(now, combined) {
					set(name, combined, mergedStamp(stamp, op.Stamp))
				}
				break
			}
			other := value
			if later {
				other = now
				set(name, value, op.Stamp)
			}
			// Someone who overwrites themselves means to.
			if !same(other, nil) && deviceOf(stamp) != deviceOf(op.Stamp) {
				gone = append(gone, lost{name, plain(other)})
			}
		}
	}
	for name, value := range op.Fields {
		from := typ.Field(name).From
		text, together := op.Fields[from]
		switch {
		case from == "" || !together:
		case same(e.Fields[from], text):
			set(name, value, e.Stamps[from])
		case !same(e.Fields[from], before[from]):
			set(name, json.RawMessage("null"), e.Stamps[from])
		}
	}

	if typ.PartOf == "" || deviceOf(deletedAt) == deviceOf(op.Stamp) {
		return changed, gone
	}
	switch {
	case deletes && !wasDeleted && isTrue(e.Fields[schema.DeletedField]):
		// What others changed before this, unknown to whoever deletes it.
		for _, name := range slices.Sorted(maps.Keys(op.Was)) {
			if now := e.Fields[name]; typ.Field(name).Merge != "" && !same(now, op.Was[name]) && !same(now, nil) {
				gone = append(gone, lost{name, plain(now)})
			}
		}
	case !deletes && wasDeleted:
		gone = nil // what's in the entity can't be seen either
		for _, name := range slices.Sorted(maps.Keys(op.Was)) {
			if value, ok := op.Fields[name]; ok && typ.Field(name).Merge != "" && !same(value, nil) {
				gone = append(gone, lost{name, plain(value)})
			}
		}
	}
	return changed, gone
}

// combine makes one value of two changes, or reports that it can't.
func combine(field schema.Field, was, now, value json.RawMessage, op Op, later bool) (json.RawMessage, bool) {
	before, _ := plain(was).(string)
	theirs, _ := plain(now).(string)
	ours, _ := plain(value).(string)
	var out string
	switch field.Merge {
	case schema.Words, schema.Prose:
		if !later {
			theirs, ours = ours, theirs
		}
		var ok bool
		if out, ok = mergeTexts(before, theirs, ours, field.Merge == schema.Prose); !ok {
			return nil, false
		}
	case schema.Amounts:
		added, _ := plain(op.Add[field.Name]).(string)
		taken, _ := plain(op.Take[field.Name]).(string)
		if added == "" && taken == "" {
			return nil, false
		}
		out = subtractQuantities(addQuantities(theirs, added, field.MaxLength()), taken)
	default:
		return nil, false
	}
	if schema.Length(out) > field.MaxLength() {
		return nil, false
	}
	raw, err := json.Marshal(out)
	return raw, err == nil
}

// plain returns a value as it is for people: nil if it's the default.
func plain(raw json.RawMessage) (v any) {
	if json.Unmarshal(raw, &v) != nil || v == "" || v == false {
		return nil
	}
	return v
}

func same(a, b json.RawMessage) bool { return plain(a) == plain(b) }

func deviceOf(stamp string) string {
	_, device, _ := strings.Cut(stamp, "-")
	return device
}

// mergedStamp is for a value that's nobody's own. It's as late as the later one.
func mergedStamp(a, b string) string { return max(a, b)[:17] + "merged00" }

func laterStamp(now, op string) string {
	if op > now {
		return op
	}
	return mergedStamp(now, op)
}
