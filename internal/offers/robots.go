package offers

import (
	"regexp"
	"strconv"
	"strings"
	"time"
)

// robots is what a robots.txt says to us. The zero value allows everything.
type robots struct {
	rules  []rule
	delay  time.Duration
	visits [][2]int // open from and to, in minutes after midnight UTC
}

type rule struct {
	allow   bool
	length  int // the longest rule that matches decides
	pattern *regexp.Regexp
}

// parseRobots picks the group for the given name, or else the one for "*".
func parseRobots(text, name string) robots {
	var ours, everyone robots
	var found bool
	var current []*robots // the group being read may be for both
	inNames := false
	for line := range strings.Lines(text) {
		line, _, _ = strings.Cut(line, "#")
		key, value, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		key, value = strings.ToLower(strings.TrimSpace(key)), strings.TrimSpace(value)
		if key == "user-agent" {
			if !inNames {
				current = nil
			}
			inNames = true
			switch strings.ToLower(value) {
			case name:
				found = true
				current = append(current, &ours)
			case "*":
				current = append(current, &everyone)
			}
			continue
		}
		if key == "sitemap" {
			continue
		}
		inNames = false
		for _, r := range current {
			r.add(key, value)
		}
	}
	if found {
		return ours
	}
	return everyone
}

var visitTime = regexp.MustCompile(`^(\d\d):?(\d\d)\s*-\s*(\d\d):?(\d\d)`)

func (r *robots) add(key, value string) {
	switch key {
	case "allow", "disallow":
		if value == "" {
			return
		}
		pattern := strings.ReplaceAll(regexp.QuoteMeta(strings.TrimSuffix(value, "$")), `\*`, ".*")
		if strings.HasSuffix(value, "$") {
			pattern += "$"
		}
		r.rules = append(r.rules, rule{key == "allow", len(value), regexp.MustCompile("^" + pattern)})
	case "crawl-delay":
		if s, err := strconv.ParseFloat(value, 64); err == nil && s > 0 {
			r.delay = time.Duration(min(s, 3600) * float64(time.Second))
		}
	case "visit-time":
		if m := visitTime.FindStringSubmatch(value); m != nil {
			minutes := func(h, m string) int {
				hours, _ := strconv.Atoi(h)
				mins, _ := strconv.Atoi(m)
				return hours*60 + mins
			}
			r.visits = append(r.visits, [2]int{minutes(m[1], m[2]), minutes(m[3], m[4])})
		}
	}
}

func (r *robots) allows(path string) bool {
	allow, length := true, -1
	for _, rule := range r.rules {
		if rule.pattern.MatchString(path) && (rule.length > length || rule.length == length && rule.allow) {
			allow, length = rule.allow, rule.length
		}
	}
	return allow
}

func (r *robots) open(now time.Time) bool {
	now = now.UTC()
	minute := now.Hour()*60 + now.Minute()
	for _, v := range r.visits {
		if v[0] <= v[1] && v[0] <= minute && minute < v[1] || v[0] > v[1] && (minute >= v[0] || minute < v[1]) {
			return true
		}
	}
	return len(r.visits) == 0
}
