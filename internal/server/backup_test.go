package server

import (
	"encoding/json"
	"io"
	"net/http"
	"testing"

	"github.com/simonschneider/butterbean/internal/store"
)

func (e *env) backup(path, authorization string, out any) (int, []byte) {
	e.Helper()
	req, _ := http.NewRequest("GET", e.url+path, nil)
	if authorization != "" {
		req.Header.Set("Authorization", authorization)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		e.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	if out != nil {
		if err := json.Unmarshal(body, out); err != nil {
			e.Fatalf("%v: %s", err, body)
		}
	}
	return res.StatusCode, body
}

func (c *client) backupToken() string {
	c.env.Helper()
	var made struct{ Token string }
	c.call("POST", "/api/backup/tokens", nil, 201, &made)
	return "Bearer " + made.Token
}

func TestBackupHasWhatTheUserSees(t *testing.T) {
	e := newEnv(t)
	anna, bert := e.login("Anna"), e.login("Bert")
	anna.sync(write("book", "annas-book", "annas-book", "Weekdays"), write("tastes", "annas-tastes", "annas-tastes", ""))
	recipe := write("recipe", "annas-book", "recipe-stew", "")
	recipe["fields"] = map[string]any{"title": "Stew", "photo": "photo-of-stew", "notes": "", "servings": 4}
	lost := write("recipe", "annas-book", "recipe-soup", "")
	lost["fields"] = map[string]any{"title": "Soup", "photo": "photo-is-lost"}
	gone := write("recipe", "annas-book", "recipe-gone", "")
	gone["fields"] = map[string]any{"title": "Gone", "deleted": true}
	mine, theirs := write("swipe", "annas-book", "swipe-by-anna", ""), write("swipe", "annas-book", "swipe-by-bert", "")
	mine["fields"] = map[string]any{"user": anna.user.ID, "yes": 1}
	theirs["fields"] = map[string]any{"user": bert.user.ID, "yes": 1}
	for i, r := range anna.sync(recipe, lost, gone, mine, theirs).Results {
		if r != store.Accepted {
			t.Fatalf("op %d: %s", i, r)
		}
	}
	bert.sync(write("list", "berts-list", "berts-list", "Bert's"))
	jpeg := []byte("\xff\xd8\xff\xe0 a stew")
	if _, err := e.store.AddPhoto(t.Context(), "photo-of-stew", store.Photo{Type: "image/jpeg", Data: jpeg}); err != nil {
		t.Fatal(err)
	}

	token := anna.backupToken()
	var got store.Export
	if status, body := e.backup("/api/backup", token, &got); status != 200 {
		t.Fatalf("got %d %s", status, body)
	}
	found := map[string]store.SavedEntity{}
	for _, entity := range got.Entities {
		found[entity.ID] = entity
	}
	if len(found) != 4 || found["annas-book"].Type != "book" || found["recipe-soup"].ID == "" || found["swipe-by-anna"].ID == "" || got.User != anna.user.ID {
		t.Fatalf("got %+v", got)
	}
	if stew, _ := json.Marshal(found["recipe-stew"].Fields); string(stew) != `{"photo":"photo-of-stew","servings":4,"title":"Stew"}` {
		t.Errorf("got %s", stew)
	}
	if len(got.Photos) != 1 || got.Photos[0] != (store.SavedPhoto{ID: "photo-of-stew", Type: "image/jpeg", Size: int64(len(jpeg))}) {
		t.Errorf("got %+v", got.Photos)
	}
	if status, body := e.backup("/api/backup/photos/photo-of-stew", token, nil); status != 200 || string(body) != string(jpeg) {
		t.Errorf("got %d %q", status, body)
	}

	var tokens []store.BackupToken
	anna.call("GET", "/api/backup/tokens", nil, 200, &tokens)
	if len(tokens) != 1 || tokens[0].UsedAt == nil {
		t.Fatalf("got %+v", tokens)
	}
	bert.call("DELETE", "/api/backup/tokens/"+tokens[0].ID, nil, 204, nil)
	if status, _ := e.backup("/api/backup", token, nil); status != 200 {
		t.Error("someone else removed the token")
	}
	anna.call("DELETE", "/api/backup/tokens/"+tokens[0].ID, nil, 204, nil)
	for _, path := range []string{"/api/backup", "/api/backup/photos/photo-of-stew"} {
		if status, _ := e.backup(path, token, nil); status != 401 {
			t.Errorf("%s: a removed token still works: %d", path, status)
		}
	}
}

func TestBackupTokensOnlyDownload(t *testing.T) {
	e := newEnv(t)
	token := e.login("Anna").backupToken()
	for _, path := range []string{"/api/me", "/api/backup/tokens", "/api/agents", "/api/photos/photo-of-stew"} {
		if status, _ := e.backup(path, token, nil); status != 401 {
			t.Errorf("%s: got %d", path, status)
		}
	}
	for _, authorization := range []string{"", "Bearer", "Bearer ", "Bearer nope", "Basic nope"} {
		for _, path := range []string{"/api/backup", "/api/backup/photos/photo-of-stew"} {
			if status, _ := e.backup(path, authorization, nil); status != 401 {
				t.Errorf("%q: got %d", authorization, status)
			}
		}
	}
	e.anonymous().call("POST", "/api/backup/tokens", nil, 401, nil)
}
