package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"html"
	"regexp"
	"strings"

	"github.com/simonschneider/butterbean/internal/schema"
)

var (
	htmlCode   = regexp.MustCompile(`&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]*);`)
	htmlBreak  = regexp.MustCompile(`(?i)<(?:br|/p|/li|/div|/h[1-6])\b[^<>]*>`)
	htmlTag    = regexp.MustCompile(`(?i)</?(?:a|b|strong|i|em|u|small|span|font|p|div|ul|ol|li|h[1-6])(?:\s[^<>]*)?/?>`)
	htmlSpaces = strings.NewReplacer("\u00a0", " ", "\u2002", " ", "\u2003", " ", "\u2009", " ", "\u00ad", "")
)

// plainText is the same as the web app's in web/src/recipes/html.ts.
// testdata/html.json holds cases for both.
func plainText(s string) string {
	for range 2 { // some codes are escaped twice
		s = htmlCode.ReplaceAllStringFunc(s, func(code string) string {
			// What isn't a code is left with its semicolon, or as U+FFFD.
			if c := html.UnescapeString(code); !strings.HasSuffix(c, ";") && c != "\uFFFD" {
				return c
			}
			return code
		})
	}
	return htmlSpaces.Replace(htmlTag.ReplaceAllString(htmlBreak.ReplaceAllString(s, "\n"), ""))
}

// The texts of recipes, and whether they may have several lines.
var recipeTexts = map[string]map[string]bool{
	"recipe":     {"title": false, "servingsUnit": false, "notes": true, "nutrition": true, "sourceName": false},
	"ingredient": {"text": false, "name": false, "note": false},
	"step":       {"text": true},
	"recipeTag":  {"name": false},
}

// correctRecipeTexts takes the HTML out of recipes imported before the app did
// that itself.
//
// The texts keep their stamps, as nobody edited them: an edit still waiting on
// a device wins as it would have before. Devices take over the corrected texts
// because the entities get new sequence numbers.
//
// The name of an ingredient is only corrected, not read from the text again,
// as only the app can do that. It does when someone edits the line.
func (s *Store) correctRecipeTexts(ctx context.Context, tx *sql.Tx) error {
	entities, err := collect(ctx, tx, scanEntity, `
		SELECT e.id, e.type, e.scope_id, e.seq, e.fields, e.stamps
		FROM entities e JOIN scopes s ON s.id = e.scope_id AND s.deleted_at IS NULL
		WHERE e.type IN ('recipe', 'ingredient', 'step', 'recipeTag') ORDER BY e.seq`)
	if err != nil {
		return err
	}
	for _, e := range entities {
		changed := false
		for name, multiline := range recipeTexts[e.Type] {
			var before string
			if raw, ok := e.Fields[name]; !ok || json.Unmarshal(raw, &before) != nil {
				continue
			}
			if !htmlCode.MatchString(before) && !htmlBreak.MatchString(before) && !htmlTag.MatchString(before) {
				continue
			}
			after := strings.TrimSpace(plainText(before))
			if !multiline {
				after = strings.Join(strings.Fields(after), " ")
			}
			if after == before {
				continue
			}
			if e.Fields[name], err = json.Marshal(after); err != nil {
				return err
			}
			changed = true
			if after == "" && name == "text" {
				// It was only a space. An import skips those.
				gone := map[string]json.RawMessage{schema.DeletedField: json.RawMessage("true")}
				typ, _ := schema.Lookup(e.Type)
				merge(typ, &e, Op{Fields: gone, Stamp: s.clock.next(s.now())})
			}
		}
		if !changed {
			continue
		}
		if err := save(ctx, tx, e); err != nil {
			return err
		}
	}
	return nil
}
