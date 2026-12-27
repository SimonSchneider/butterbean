package store

import (
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/simonschneider/butterbean/internal/schema"
)

// What web/src/quantities.ts does, for merging. Quantities are text, as people
// write them: "2 + 500 g".

var amountPattern = regexp.MustCompile(`^([0-9]+(?:[.,][0-9]+)?)[\s\p{Z}]*([^0-9\s\p{Z}/.,-]*)$`)

type amount struct {
	n    float64
	unit string
}

func readAmount(text string) (amount, bool) {
	found := amountPattern.FindStringSubmatch(strings.TrimSpace(text))
	if found == nil {
		return amount{}, false
	}
	n, err := strconv.ParseFloat(strings.Replace(found[1], ",", ".", 1), 64)
	return amount{n, strings.ToLower(found[2])}, err == nil
}

func quantityParts(text string) []string {
	if text == "" {
		return nil
	}
	return strings.Split(text, " + ")
}

func roundQuantity(n float64) float64 { return math.Floor(n*1000+0.5) / 1000 }

// writeAmount writes decimals the way that the original does.
func writeAmount(n float64, unit, original string) string {
	text := strconv.FormatFloat(roundQuantity(n), 'f', -1, 64)
	if strings.Contains(original, ",") {
		text = strings.Replace(text, ".", ",", 1)
	}
	if unit != "" {
		text += " " + unit
	}
	return text
}

// addQuantities adds up what has the same unit and lists the rest, unless
// that gets too long.
func addQuantities(a, b string, longest int) string {
	parts := quantityParts(a)
	for _, added := range quantityParts(b) {
		y, ok := readAmount(added)
		i := slices.IndexFunc(parts, func(p string) bool { x, isAmount := readAmount(p); return ok && isAmount && x.unit == y.unit })
		if i < 0 {
			parts = append(parts, added)
			continue
		}
		x, _ := readAmount(parts[i])
		parts[i] = writeAmount(x.n+y.n, y.unit, parts[i]+added)
	}
	sum := strings.Join(parts, " + ")
	if schema.Length(sum) > longest {
		return a
	}
	return sum
}

// subtractQuantities takes away what has the same unit, down to nothing.
func subtractQuantities(from, taken string) string {
	parts := quantityParts(from)
	for _, less := range quantityParts(taken) {
		y, ok := readAmount(less)
		i := slices.IndexFunc(parts, func(p string) bool {
			x, isAmount := readAmount(p)
			return ok && isAmount && x.unit == y.unit || !ok && p == less
		})
		if i < 0 {
			continue
		}
		x, _ := readAmount(parts[i])
		switch left := x.n - y.n; {
		case !ok || roundQuantity(left) <= 0:
			parts = slices.Delete(parts, i, i+1)
		case left != x.n:
			parts[i] = writeAmount(left, y.unit, parts[i]+less)
		}
	}
	return strings.Join(parts, " + ")
}
