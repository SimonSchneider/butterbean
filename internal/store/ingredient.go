package store

import (
	"regexp"
	"strings"
	"unicode/utf16"

	"github.com/simonschneider/butterbean/internal/schema"
)

// For lines changed on the server the app hasn't supplied its derived fields.
// Only the shopping name is needed here. Keep this in step with parseIngredient
// in web/src/recipes/ingredient.ts using testdata/ingredient-names.json.
const (
	ingredientNumber = `(?:\d+ \d+[/⁄]\d+|\d+[/⁄]\d+|(?:\d+ ?)?[½⅓⅔¼¾⅛⅜⅝⅞⅕]|\d{1,3}(?: \d{3})+|\d+(?:[.,]\d+)?)`
	ingredientRange  = `(?:(?:ca|cirka|c:a|ungefär|about|approx)\.? ?)?` + ingredientNumber + `(?: ?(?:-|–|—|till|to) ?` + ingredientNumber + `)?`
	ingredientUnits  = " g gr gram grams hg hekto kg kilo kilogram ml milliliter cl centiliter dl deciliter l liter litre litres liters krm kryddmått " +
		"tsk tesked teskedar tsp teaspoon teaspoons msk matsked matskedar tbsp tablespoon tablespoons cup cups kopp koppar oz ounce ounces lb lbs pound pounds " +
		"st styck stycken pcs bit bitar piece pieces klyfta klyftor clove cloves skiva skivor slice slices burk burkar can cans tin tins jar jars flaska flaskor bottle bottles " +
		"paket pkt förp förpackning förpackningar pack packs package packages påse påsar bag bags knippe knippen knippa knippor bunt buntar bunch bunches kruka krukor " +
		"kvist kvistar sprig sprigs stjälk stjälkar stalk stalks nypa nypor pinch pinches näve nävar handfull handful handfuls port portion portioner portions droppe droppar drop drops "
)

var (
	leadingAmount  = regexp.MustCompile(`(?i)^` + ingredientRange + `(?: ?[x×] ?` + ingredientNumber + `)?`)
	trailingAmount = regexp.MustCompile(`(?i)[ ,:]+` + ingredientRange + ` ?(\p{L}+)\.?$`)
	leadingUnit    = regexp.MustCompile(`^(\p{L}+)\.?`)
	singleAmount   = regexp.MustCompile(`(?i)^(?:(en halv|ett halvt|halv|halvt|half an?)|en|ett|an|a|one) `)
	parentheses    = regexp.MustCompile(`\([^()]*\)`)
	ofIngredient   = regexp.MustCompile(`(?i)^(?:of|av) `)
)

func isIngredientUnit(word string) bool {
	return strings.Contains(ingredientUnits, " "+strings.ToLower(word)+" ")
}

func ingredientName(line string) string {
	name := oneLine(line)
	amount := leadingAmount.FindString(name)
	// "A pinch of salt" has a unit, "a green pepper" has none.
	needsUnit := false
	if single := singleAmount.FindStringSubmatch(name); single != nil {
		amount, needsUnit = single[0], single[1] == ""
	}
	if amount != "" {
		rest := strings.TrimSpace(name[len(amount):])
		if unit := leadingUnit.FindStringSubmatch(rest); unit != nil && isIngredientUnit(unit[1]) {
			name = strings.TrimSpace(rest[len(unit[0]):])
		} else if !needsUnit && !strings.HasPrefix(rest, "%") {
			name = rest
		}
	} else if m := trailingAmount.FindStringSubmatch(name); m != nil && isIngredientUnit(m[1]) {
		name = strings.TrimSuffix(name, m[0])
	}
	name = oneLine(parentheses.ReplaceAllString(name, " "))
	// "2 burkar, avrunna, svarta bönor" puts the preparation first.
	if rest, ok := strings.CutPrefix(name, ", "); ok {
		_, after, more := strings.Cut(rest, ", ")
		if more {
			name = after
		}
	}
	name, _, _ = strings.Cut(strings.TrimLeft(name, " ,.:;-"), ", ")
	name = strings.Trim(ofIngredient.ReplaceAllString(name, ""), " ,.:;*-")
	if name == "" {
		name = strings.TrimSpace(line) // toItem also keeps the line if it has no separate name
	}
	if schema.Length(name) > 200 {
		name = string(utf16.Decode(utf16.Encode([]rune(name))[:200]))
	}
	return name
}
