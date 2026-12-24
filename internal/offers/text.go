package offers

import (
	"math"
	"regexp"
	"strconv"
	"strings"
)

// formatKronor writes an amount as Swedish shops do: "45 kr", "49,90 kr".
func formatKronor(n float64) string {
	if n == math.Trunc(n) {
		return strconv.FormatFloat(n, 'f', 0, 64) + " kr"
	}
	return strings.Replace(strconv.FormatFloat(n, 'f', 2, 64), ".", ",", 1) + " kr"
}

// formatDeal writes "45 kr/st" or "2 för 45 kr".
func formatDeal(price float64, count int, unit string) string {
	if count > 1 {
		return strconv.Itoa(count) + " för " + formatKronor(price)
	}
	if unit == "" {
		return formatKronor(price)
	}
	return formatKronor(price) + "/" + unit
}

var comparePattern = regexp.MustCompile(`^(\d+(?:[ \x{a0}]\d{3})*(?:[.,]\d+)?)\s*(?:kr|:-)?\s*/\s*(kg|liter|l|st)\b`)

// parseCompare reads a comparison price such as "90kr/kg" or "17,09 kr/l".
// A range means several products, so it gives nothing.
func parseCompare(text string) (price float64, per string) {
	m := comparePattern.FindStringSubmatch(strings.TrimSpace(text))
	if m == nil {
		return 0, ""
	}
	n, err := strconv.ParseFloat(strings.NewReplacer(" ", "", "\u00a0", "", ",", ".").Replace(m[1]), 64)
	if err != nil {
		return 0, ""
	}
	if m[2] == "liter" {
		m[2] = "l"
	}
	return n, m[2]
}
