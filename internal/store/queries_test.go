package store

import (
	"strings"
	"testing"
)

// Where reading rows costs money, these would read the whole database many
// times a day, or for every recipe that an agent goes through.
func TestQueriesAboutEverybodyUseAnIndex(t *testing.T) {
	f := newFixture(t)
	for query, index := range map[string]string{
		usersWithPhoto:     "recipes_by_photo",
		noteUnusedPhotos:   "recipes_by_photo",
		chosenBranches:     "shops",
		recipeParts + "?)": "recipe_parts",
	} {
		rows, err := f.db.Query("EXPLAIN QUERY PLAN "+query, "x")
		f.must(err)
		var plan strings.Builder
		for rows.Next() {
			var id, parent, unused int
			var detail string
			f.must(rows.Scan(&id, &parent, &unused, &detail))
			plan.WriteString(detail + "\n")
		}
		f.must(rows.Close())
		if !strings.Contains(plan.String(), "INDEX "+index) || strings.Contains(plan.String(), "SCAN e\n") {
			t.Errorf("%s\nplan:\n%s", query, plan.String())
		}
	}
}
