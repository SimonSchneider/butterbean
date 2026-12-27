package store

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"sync"
	"time"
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

// merge applies written fields to an entity's fields and stamps, keeping
// whichever value is newer, field by field. It reports whether anything
// changed. testdata/merge.json holds cases shared with the web app.
func merge(fields map[string]json.RawMessage, stamps map[string]string, written map[string]json.RawMessage, stamp string) bool {
	changed := false
	for name, value := range written {
		if stamp > stamps[name] {
			fields[name] = value
			stamps[name] = stamp
			changed = true
		}
	}
	return changed
}
