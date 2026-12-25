package webimport

import (
	"html"
	"regexp"
	"slices"
	"strings"
)

// Some sites describe their recipes in the attributes of the page's visible
// elements instead, as microdata: itemscope, itemtype and itemprop.
var (
	// What isn't closed goes on to the end of the page, as in browsers.
	notMarkup = `<!--.*?(?:-->|$)|<script\b.*?(?:</script\s*>|$)|<style\b.*?(?:</style\s*>|$)|<textarea\b.*?(?:</textarea\s*>|$)|<title\b.*?(?:</title\s*>|$)`
	hidden    = regexp.MustCompile(`(?is)` + notMarkup)
	markup    = regexp.MustCompile(`(?is)` + notMarkup + `|<(/?)([a-z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>`)
	attribute = regexp.MustCompile(`([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?`)
	spaces    = regexp.MustCompile(`\s+`)
)

// Elements without content, which are never closed.
var void = []string{"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}

// Deeper pages than this aren't written for people. Browsers have a limit too.
const maxDepth = 512

type element struct {
	name  string
	start int      // where its content starts
	props []string // what it says about the item around it
	of    object   // that item
	item  object   // the item that it is itself, if any
}

// microdata returns the page's items in the form that they'd have in JSON-LD.
func microdata(page string) []any {
	var items []any
	var open []element
	budget := 4 * len(page) // nested properties repeat each other's text

	// end closes the innermost element, whose content ends at the position.
	end := func(at int) {
		e := open[len(open)-1]
		open = open[:len(open)-1]
		inner := ""
		if (e.item != nil || len(e.props) > 0) && at-e.start <= budget {
			budget -= at - e.start
			// Line breaks in the source mean nothing. Those in the text are tags.
			inner = spaces.ReplaceAllString(hidden.ReplaceAllString(page[e.start:at], " "), " ")
		}
		if e.item == nil {
			set(e.of, e.props, inner)
		} else if e.item["text"] == nil && e.item["name"] == nil && e.item["itemListElement"] == nil {
			e.item["text"] = inner // such as a step with nothing but its text
		}
	}

	for _, m := range markup.FindAllStringSubmatchIndex(page, -1) {
		if m[4] < 0 {
			continue
		}
		name := strings.ToLower(page[m[4]:m[5]])
		if m[2] < m[3] {
			for i := len(open) - 1; i >= 0; i-- {
				if open[i].name == name {
					for len(open) > i {
						end(m[0])
					}
					break
				}
			}
			continue
		}
		attrs := attributes(page[m[6]:m[7]])
		e := element{name: name, start: m[1]}
		for i := len(open) - 1; i >= 0 && e.of == nil; i-- {
			e.of = open[i].item
		}
		if e.of != nil {
			e.props = strings.Fields(attrs["itemprop"])
		}
		if _, ok := attrs["itemscope"]; ok {
			e.item = object{}
			for _, t := range strings.Fields(attrs["itemtype"]) {
				add(e.item, "@type", t)
			}
			if len(e.props) > 0 {
				set(e.of, e.props, e.item)
			} else {
				items = append(items, e.item)
			}
		} else {
			e.props = slices.DeleteFunc(e.props, func(p string) bool {
				v := value(p, attrs)
				if v != "" {
					add(e.of, p, v)
				}
				return v != ""
			})
		}
		if slices.Contains(void, name) || strings.HasSuffix(page[m[6]:m[7]], "/") {
			continue
		}
		if len(open) == maxDepth {
			break
		}
		open = append(open, e)
	}
	for len(open) > 0 {
		end(len(page))
	}
	return items
}

func attributes(s string) map[string]string {
	out := map[string]string{}
	for _, a := range attribute.FindAllStringSubmatch(s, -1) {
		name := strings.ToLower(a[1])
		if _, ok := out[name]; !ok {
			out[name] = html.UnescapeString(a[2] + a[3] + a[4])
		}
	}
	return out
}

// value finds a property's value in the element's attributes, if it's there
// rather than in the content.
func value(prop string, attrs map[string]string) string {
	names := []string{"content", "datetime"}
	switch prop {
	case "image", "url", "contentUrl":
		names = []string{"content", "src", "href"}
	}
	for _, n := range names {
		if v := attrs[n]; v != "" {
			return v
		}
	}
	return ""
}

func set(o object, props []string, v any) {
	for _, p := range props {
		add(o, p, v)
	}
}

// add gives an item one more value of a property. Only several are a list.
func add(o object, prop string, v any) {
	if v == "" {
		return
	}
	switch old := o[prop].(type) {
	case nil:
		o[prop] = v
	case []any:
		o[prop] = append(old, v)
	default:
		o[prop] = []any{old, v}
	}
}
