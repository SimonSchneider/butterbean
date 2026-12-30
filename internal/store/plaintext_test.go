package store

import (
	"encoding/json"
	"os"
	"testing"
)

func TestPlainText(t *testing.T) {
	raw, err := os.ReadFile("../../testdata/html.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct{ In, Out string }
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		if got := plainText(c.In); got != c.Out {
			t.Errorf("%q became %q, want %q", c.In, got, c.Out)
		}
	}
}

// upgrade opens the database again as if it came from before migration 004.
func (f *fixture) upgrade() {
	f.Helper()
	_, err := f.db.Exec(`
		DROP INDEX recipes_by_photo; DROP INDEX shops; DROP INDEX recipe_parts; DROP TABLE backup_tokens; DROP TABLE sync_cursors; DROP TABLE merged_edits; DROP TABLE agents; DROP TABLE agent_codes;
		DROP TABLE sessions; DROP TABLE passkeys; DROP TABLE passkey_challenges; DROP TABLE passkey_links;
		CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL) STRICT;
		PRAGMA user_version = 3`)
	f.must(err)
	f.must(f.Store.Close())
	reopened, err := Open(f.path)
	f.must(err)
	f.Store = reopened
}

func (d *device) wantField(id, name, want string) {
	d.f.Helper()
	if got := string(d.entities[id].Fields[name]); got != want {
		d.f.Errorf("%s of %s is %s, want %s", name, id, got, want)
	}
}

func TestCorrectsImportedRecipes(t *testing.T) {
	f := newFixture(t)
	anna := f.user("anna")
	edited := f.op("step", "book0001", "step0002", `{"text":"R&ouml;r om."}`)
	waiting := f.op("step", "book0001", "step0003", `{"text":"V&auml;nta."}`)
	anna.push(
		f.op("book", "book0001", "book0001", `{"name":"Mat"}`),
		f.op("recipe", "book0001", "recipe01", `{"title":"K&aring;lsoppa","notes":"Gott.\n\nMed br&ouml;d.","sourceUrl":"https://example.com/?a&amp;b"}`),
		f.op("ingredient", "book0001", "ingred01", `{"text":"2 dl gr&auml;dde,&nbsp; vispad","name":"gr&auml;dde","quantity":2}`),
		f.op("step", "book0001", "step0001", `{"text":"<b>S&aring;s</b><br>Vispa.","position":1}`),
		edited, waiting,
		f.op("step", "book0001", "step0004", `{"text":"&nbsp;"}`),
		f.op("step", "book0001", "step0005", `{"text":"Klart."}`),
		f.op("book", "book0002", "book0002", `{"name":"Borttagen"}`),
		f.op("step", "book0002", "step0006", `{"text":"R&ouml;r."}`),
	)
	anna.push(
		f.op("step", "book0001", "step0002", `{"text":"Rör försiktigt."}`),
		f.op("book", "book0002", "book0002", `{"deleted":true}`),
	)
	// Made offline before the upgrade, and sent after it.
	late := f.op("step", "book0001", "step0003", `{"text":"Vänta länge."}`)
	stamps := anna.entities["step0001"].Stamps["text"]
	untouched := anna.entities["step0005"].seq

	f.upgrade()
	anna.sync()
	anna.wantField("recipe01", "title", `"Kålsoppa"`)
	anna.wantField("recipe01", "notes", `"Gott.\n\nMed bröd."`)
	anna.wantField("ingred01", "text", `"2 dl grädde, vispad"`)
	anna.wantField("ingred01", "name", `"grädde"`)
	anna.wantField("ingred01", "quantity", `2`)
	anna.wantField("step0001", "text", `"Sås\nVispa."`)
	anna.wantField("step0001", "position", `1`)
	anna.wantField("step0002", "text", `"Rör försiktigt."`)
	anna.wantField("step0003", "text", `"Vänta."`)
	// Upgrading from a raw sequence cursor now sends a fresh snapshot,
	// which excludes tombstones. Check the deletion on both sides.
	if _, ok := anna.entities["step0004"]; ok {
		t.Error("the empty step is still on the device")
	}
	var deleted bool
	f.must(f.db.QueryRow(`SELECT deleted FROM entities WHERE id = 'step0004'`).Scan(&deleted))
	if !deleted {
		t.Error("the empty step was not marked as deleted")
	}
	if got := anna.entities["step0001"].Stamps["text"]; got != stamps {
		t.Errorf("the stamp became %s, want %s", got, stamps)
	}
	if got := anna.entities["step0005"].seq; got != untouched {
		t.Errorf("a step without codes was changed")
	}
	if _, ok := anna.scopes["book0002"]; ok {
		t.Error("a deleted book came back")
	}

	// Sending the import again changes nothing, and the late edit wins.
	anna.push(waiting, late)
	anna.wantField("step0003", "text", `"Vänta länge."`)

	// Nothing is left to correct.
	var before, after int
	f.must(f.db.QueryRow(`SELECT seq FROM sync_state`).Scan(&before))
	f.upgrade()
	f.must(f.db.QueryRow(`SELECT seq FROM sync_state`).Scan(&after))
	if before != after {
		t.Errorf("a second run changed %d entities", after-before)
	}
}
