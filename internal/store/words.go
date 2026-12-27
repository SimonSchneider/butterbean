package store

import (
	"regexp"
	"slices"
	"strings"
)

// Merging two changes to one text, word by word. web/src/sync/words.ts is the
// other implementation, and testdata/conflicts.json holds cases for both.

// The two languages disagree on what else is a space.
const spaces = " \t\r\n\u00a0"

var wordsAndSpaces = regexp.MustCompile("[" + spaces + "]+|[^" + spaces + "]+")

// maxCells limits the work for texts that have little in common.
const maxCells = 1_000_000

// hunk replaces the words of the original from and up to some place.
type hunk struct {
	from, to int
	text     string
}

// mergeTexts makes both changes to a text, unless they are to the same words.
// In prose they may touch, so that what both add at the end is kept.
func mergeTexts(was, earlier, later string, prose bool) (string, bool) {
	words := wordsAndSpaces.FindAllString(was, -1)
	a, b := hunks(words, earlier), hunks(words, later)
	var out strings.Builder
	at := 0
	apply := func(h hunk) {
		out.WriteString(strings.Join(words[at:h.from], ""))
		out.WriteString(h.text)
		at = h.to
	}
	for len(a) > 0 && len(b) > 0 {
		x, y := a[0], b[0]
		if x == y {
			apply(x)
			a, b = a[1:], b[1:]
			continue
		}
		if prose && x.from == x.to && y.from == y.to && x.from == y.from {
			apply(hunk{x.from, x.to, joinAdded(x.text, y.text)})
			a, b = a[1:], b[1:]
			continue
		}
		first, second := x, y
		if y.from < x.from || y.from == x.from && y.to < x.to {
			first, second = y, x
		}
		if second.from < first.to {
			return "", false
		}
		if !prose && strings.Trim(strings.Join(words[first.to:second.from], ""), spaces) == "" {
			return "", false
		}
		apply(first)
		if first == x {
			a = a[1:]
		} else {
			b = b[1:]
		}
	}
	for _, h := range append(a, b...) {
		apply(h)
	}
	out.WriteString(strings.Join(words[at:], ""))
	return out.String(), true
}

// joinAdded joins what two people added in the same place.
func joinAdded(a, b string) string {
	switch {
	case strings.HasPrefix(b, a):
		return b
	case strings.HasPrefix(a, b):
		return a
	case strings.ContainsAny(a[len(a)-1:], " \t\r\n") || strings.ContainsAny(b[:1], " \t\r\n"):
		return a + b
	}
	return a + "\n" + b
}

// hunks returns what makes the words into the other text, in order.
func hunks(words []string, text string) []hunk {
	other := wordsAndSpaces.FindAllString(text, -1)
	start := 0
	for start < len(words) && start < len(other) && words[start] == other[start] {
		start++
	}
	end := 0
	for end < len(words)-start && end < len(other)-start && words[len(words)-1-end] == other[len(other)-1-end] {
		end++
	}
	a, b := words[start:len(words)-end], other[start:len(other)-end]
	if len(a) == 0 && len(b) == 0 {
		return nil
	}
	if len(a)*len(b) > maxCells {
		return []hunk{{start, start + len(a), strings.Join(b, "")}}
	}
	// Length of the longest common subsequence from i and j onwards.
	width := len(b) + 1
	common := make([]int32, (len(a)+1)*width)
	for i := len(a) - 1; i >= 0; i-- {
		for j := len(b) - 1; j >= 0; j-- {
			if a[i] == b[j] {
				common[i*width+j] = common[(i+1)*width+j+1] + 1
			} else {
				common[i*width+j] = max(common[(i+1)*width+j], common[i*width+j+1])
			}
		}
	}
	var out []hunk
	for i, j := 0, 0; i < len(a) || j < len(b); {
		if i < len(a) && j < len(b) && a[i] == b[j] {
			i++
			j++
			continue
		}
		fromA, fromB := i, j
		for (i < len(a) || j < len(b)) && !(i < len(a) && j < len(b) && a[i] == b[j]) {
			if j >= len(b) || i < len(a) && common[(i+1)*width+j] >= common[i*width+j+1] {
				i++
			} else {
				j++
			}
		}
		out = append(out, hunk{start + fromA, start + i, strings.Join(b[fromB:j], "")})
	}
	return slices.Clip(out)
}
