package webimport

import (
	"bytes"
	"encoding/json"
	"html"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

// Recipe is what a page says about its recipe. The web app reads the texts
// further, such as the quantities of ingredients.
type Recipe struct {
	Title       string   `json:"title"`
	Description string   `json:"description"`
	Servings    string   `json:"servings"`
	PrepMinutes int      `json:"prepMinutes"` // 0 if unknown
	CookMinutes int      `json:"cookMinutes"`
	Ingredients []string `json:"ingredients"`
	Steps       []Step   `json:"steps"`
	Tags        []string `json:"tags"`
	Nutrition   string   `json:"nutrition"`
	SourceName  string   `json:"sourceName"`
	SourceURL   string   `json:"sourceUrl"`
	PhotoURL    string   `json:"photoUrl"`
}

// Step is a step, or the heading of the steps after it.
type Step struct {
	Text    string `json:"text"`
	Heading bool   `json:"heading"`
}

// Nearly every recipe site describes its recipes for search engines as
// schema.org data in JSON-LD, often with small mistakes. For the others, see
// microdata.
var (
	jsonLD   = regexp.MustCompile(`(?is)<script\b[^>]*\btype\s*=\s*["']?application/ld\+json\b[^>]*>(.*?)</script`)
	siteName = regexp.MustCompile(`(?is)<meta\b[^>]*\bproperty\s*=\s*["']og:site_name["'][^>]*>`)
	content  = regexp.MustCompile(`(?is)\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')`)
)

// undertian.com only says how many portions the amounts are for in a script,
// which lets people change it.
var portionen = regexp.MustCompile(`(?s)\bwindow\.recipeSettings\s*=.*?\bmultiplier:\s*(\d+),\s*unit:\s*("[^"]*")`)

type object = map[string]any

func parse(page []byte, address *url.URL) (Recipe, bool) {
	var best Recipe
	consider := func(data any) {
		for _, o := range findRecipes(data, 0) {
			// Pages may list other recipes too, with little more than a name.
			if r := read(o, address); r.Title != "" && len(r.Ingredients)+len(r.Steps) > len(best.Ingredients)+len(best.Steps) {
				best = r
			}
		}
	}
	for _, m := range jsonLD.FindAllSubmatch(page, -1) {
		var data any
		if json.Unmarshal(clean(m[1]), &data) == nil {
			consider(data)
		}
	}
	if best.Title == "" {
		consider(microdata(string(page)))
	}
	if best.Title == "" {
		return Recipe{}, false
	}
	if best.Servings == "" {
		if m := portionen.FindSubmatch(page); m != nil {
			var unit string
			if json.Unmarshal(m[2], &unit) == nil {
				best.Servings = line(string(m[1]) + " " + unit)
			}
		}
	}
	if m := siteName.Find(page); m != nil {
		if c := content.FindSubmatch(m); c != nil {
			best.SourceName = line(string(c[1]) + string(c[2]))
		}
	}
	if best.SourceName == "" {
		best.SourceName = strings.TrimPrefix(address.Hostname(), "www.")
	}
	best.SourceURL = address.String()
	return best, true
}

// clean repairs what strict JSON parsers trip over: line breaks within
// strings, and comments or CDATA marks around the data.
func clean(data []byte) []byte {
	data = bytes.TrimSpace(data)
	for _, mark := range []string{"<!--", "//<![CDATA[", "/*<![CDATA[*/", "<![CDATA["} {
		data = bytes.TrimPrefix(data, []byte(mark))
	}
	for _, mark := range []string{"-->", "//]]>", "/*]]>*/", "]]>"} {
		data = bytes.TrimSuffix(data, []byte(mark))
	}
	data = bytes.TrimRight(bytes.TrimSpace(data), ";")
	out := bytes.Map(func(r rune) rune {
		if r < ' ' {
			return ' '
		}
		return r
	}, data)
	return out
}

func findRecipes(v any, depth int) []object {
	if depth > 8 {
		return nil
	}
	var out []object
	switch v := v.(type) {
	case []any:
		for _, e := range v {
			out = append(out, findRecipes(e, depth+1)...)
		}
	case object:
		if isType(v, "Recipe") {
			return []object{v}
		}
		for _, e := range v {
			switch e.(type) {
			case []any, object:
				out = append(out, findRecipes(e, depth+1)...)
			}
		}
	}
	return out
}

func isType(o object, name string) bool {
	for _, t := range list(o["@type"]) {
		if s, ok := t.(string); ok && (s == name || strings.HasSuffix(s, "/"+name) || strings.HasSuffix(s, ":"+name)) {
			return true
		}
	}
	return false
}

func read(o object, address *url.URL) Recipe {
	r := Recipe{
		Title:       line(text(o["name"])),
		Description: paragraphs(text(o["description"])),
		Servings:    servings(o["recipeYield"]),
		PrepMinutes: minutes(o["prepTime"]),
		CookMinutes: minutes(o["cookTime"]),
		Ingredients: []string{},
		Steps:       steps(o["recipeInstructions"], 0),
		Tags:        tags(o),
		Nutrition:   nutrition(o["nutrition"]),
		PhotoURL:    photo(o["image"], address),
	}
	if total := minutes(o["totalTime"]); total > r.PrepMinutes+r.CookMinutes {
		r.CookMinutes = total - r.PrepMinutes
	}
	ingredients := list(o["recipeIngredient"])
	if len(ingredients) == 0 {
		ingredients = list(o["ingredients"]) // the property's former name
	}
	for _, i := range ingredients {
		for _, l := range strings.Split(paragraphs(text(i)), "\n") {
			if l != "" {
				r.Ingredients = append(r.Ingredients, l)
			}
		}
	}
	return r
}

// list makes one value and a list of one the same.
func list(v any) []any {
	switch v := v.(type) {
	case nil:
		return nil
	case []any:
		return v
	default:
		return []any{v}
	}
}

// text finds the text in a value: a string, or an object with a name or text.
func text(v any) string {
	switch v := v.(type) {
	case string:
		return v
	case float64:
		return strconv.FormatFloat(v, 'f', -1, 64)
	case []any:
		if len(v) > 0 {
			return text(v[0])
		}
	case object:
		for _, k := range []string{"text", "name", "@value"} {
			if s, ok := v[k].(string); ok && s != "" {
				return s
			}
		}
	}
	return ""
}

var (
	lineBreak = regexp.MustCompile(`(?i)<\s*(?:br|/p|/li|/div|/h[1-6])\b[^>]*>|\r\n|\r`)
	tag       = regexp.MustCompile(`</?[a-zA-Z][^>]*>`)
)

// paragraphs turns text that may have HTML in it into plain lines.
func paragraphs(s string) string {
	// Some sites escape twice.
	s = html.UnescapeString(html.UnescapeString(s))
	s = tag.ReplaceAllString(lineBreak.ReplaceAllString(s, "\n"), "")
	var out []string
	for _, l := range strings.Split(s, "\n") {
		if l = strings.Join(strings.FieldsFunc(l, unicode.IsSpace), " "); l != "" {
			out = append(out, l)
		}
	}
	return strings.Join(out, "\n")
}

func line(s string) string { return strings.ReplaceAll(paragraphs(s), "\n", " ") }

// servings picks the most telling of the values: sites often give both "4"
// and "4 portioner".
func servings(v any) string {
	best := ""
	for _, e := range list(v) {
		if s := line(text(e)); len(s) > len(best) {
			best = s
		}
	}
	return best
}

func steps(v any, depth int) []Step {
	out := []Step{}
	if depth > 4 {
		return out
	}
	add := func(s string) {
		for _, l := range strings.Split(paragraphs(s), "\n") {
			if l != "" {
				out = append(out, Step{Text: l})
			}
		}
	}
	for _, e := range list(v) {
		o, ok := e.(object)
		if !ok {
			if inner, ok := e.([]any); ok {
				out = append(out, steps(inner, depth+1)...)
			} else {
				add(text(e))
			}
			continue
		}
		if inner := o["itemListElement"]; inner != nil && text(o["text"]) == "" || isType(o, "HowToSection") {
			if name, ok := o["name"].(string); ok && line(name) != "" {
				out = append(out, Step{Text: line(name), Heading: true})
			}
			if inner == nil {
				inner = o["steps"]
			}
			out = append(out, steps(inner, depth+1)...)
			continue
		}
		add(text(o))
	}
	return out
}

func tags(o object) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, k := range []string{"recipeCategory", "recipeCuisine", "keywords"} {
		for _, v := range list(o[k]) {
			for _, t := range strings.Split(text(v), ",") {
				t = line(t)
				// Long ones are written for search engines, not for people.
				if key := strings.ToLower(t); t != "" && len([]rune(t)) <= 30 && !seen[key] && len(out) < 10 {
					seen[key] = true
					out = append(out, t)
				}
			}
		}
	}
	return out
}

func nutrition(v any) string {
	o, ok := v.(object)
	if !ok {
		return ""
	}
	var out []string
	for _, f := range [][2]string{
		{"servingSize", "Per"}, {"calories", "Energy"}, {"proteinContent", "Protein"}, {"carbohydrateContent", "Carbohydrates"},
		{"sugarContent", "Sugar"}, {"fatContent", "Fat"}, {"saturatedFatContent", "Saturated fat"}, {"fiberContent", "Fibre"}, {"sodiumContent", "Sodium"},
	} {
		if s := line(text(o[f[0]])); s != "" {
			out = append(out, f[1]+": "+s)
		}
	}
	return strings.Join(out, "\n")
}

func photo(v any, address *url.URL) string {
	for _, e := range list(v) {
		s, ok := e.(string)
		if o, isObject := e.(object); isObject {
			if s, ok = o["url"].(string); !ok {
				s, ok = o["contentUrl"].(string)
			}
		}
		if !ok {
			continue
		}
		if u, err := address.Parse(strings.TrimSpace(s)); err == nil && checkURL(u) == nil {
			return u.String()
		}
	}
	return ""
}

var duration = regexp.MustCompile(`(?i)^\s*P(?:(\d+)D)?(?:T(?:(\d+(?:[.,]\d+)?)H)?(?:(\d+(?:[.,]\d+)?)M)?(?:\d+(?:[.,]\d+)?S)?)?\s*$`)

// minutes reads an ISO 8601 duration such as PT1H30M.
func minutes(v any) int {
	m := duration.FindStringSubmatch(text(v))
	if m == nil {
		return 0
	}
	total := 0.0
	for i, unit := range []float64{24 * 60, 60, 1} {
		n, _ := strconv.ParseFloat(strings.Replace(m[i+1], ",", ".", 1), 64)
		total += n * unit
	}
	if total > 100_000 {
		return 0
	}
	return int(total + 0.5)
}
