package store

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

func TestPhotos(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	s, err := Open(filepath.Join(dir, "a.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	now := time.Now()
	s.now = func() time.Time { return now }
	for _, q := range []string{
		`INSERT INTO users (id, issuer, subject, name, email, created_at) VALUES ('anna', 'i', 'a', 'Anna', '', 0)`,
		`INSERT INTO scopes (id, type, created_at) VALUES ('book-0001', 'book', 0)`,
		`INSERT INTO grants (scope_id, user_id, role) VALUES ('book-0001', 'anna', 3)`,
		`INSERT INTO entities (id, type, scope_id, seq, fields, stamps) VALUES
			('recipe-01', 'recipe', 'book-0001', 1, '{"photo":"photo-used"}', '{}'),
			('recipe-02', 'recipe', 'book-0001', 2, '{}', '{}')`,
	} {
		if _, err := s.db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	add := func(id, data string) []string {
		t.Helper()
		users, err := s.AddPhoto(ctx, id, Photo{Type: "image/jpeg", Data: []byte(data)})
		if err != nil {
			t.Fatal(err)
		}
		return users
	}
	has := func(id string, want bool) {
		t.Helper()
		if _, err := s.Photo(ctx, id); (err == nil) != want || err != nil && !errors.Is(err, ErrNotFound) {
			t.Fatalf("%s: %v", id, err)
		}
	}
	sweep := func(after time.Duration) {
		t.Helper()
		now = now.Add(after)
		if err := s.DeleteUnusedPhotos(ctx); err != nil {
			t.Fatal(err)
		}
	}

	if got := add("photo-used", "one"); !reflect.DeepEqual(got, []string{"anna"}) {
		t.Fatalf("affected: %v", got)
	}
	if got := add("photo-spare", "two"); len(got) != 0 {
		t.Fatalf("affected: %v", got)
	}
	add("photo-used", "other")
	if p, _ := s.Photo(ctx, "photo-used"); string(p.Data) != "one" || p.Type != "image/jpeg" {
		t.Fatalf("a photo changed: %+v", p)
	}
	if _, err := s.AddPhoto(ctx, "../x", Photo{}); !errors.Is(err, ErrInvalid) {
		t.Fatal(err)
	}

	sweep(0)
	sweep(29 * 24 * time.Hour)
	has("photo-spare", true)
	// Used again just in time, so the clock starts over.
	setPhoto := func(id string) {
		if _, err := s.db.Exec(`UPDATE entities SET fields = json_object('photo', ?) WHERE id = 'recipe-02'`, id); err != nil {
			t.Fatal(err)
		}
	}
	setPhoto("photo-spare")
	sweep(24 * time.Hour)
	setPhoto("")
	sweep(24 * time.Hour)
	sweep(29 * 24 * time.Hour)
	has("photo-spare", true)
	sweep(2 * 24 * time.Hour)
	has("photo-spare", false)
	has("photo-used", true)

	// A backup of the open database has everything, and replaces an older one.
	to := filepath.Join(dir, "backup.db")
	if err := os.WriteFile(to, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := Backup(ctx, filepath.Join(dir, "a.db"), to); err != nil {
		t.Fatal(err)
	}
	restored, err := Open(to)
	if err != nil {
		t.Fatal(err)
	}
	defer restored.Close()
	if p, err := restored.Photo(ctx, "photo-used"); err != nil || string(p.Data) != "one" {
		t.Fatal(p, err)
	}
	if info, _ := os.Stat(to); info.Mode().Perm() != 0o600 {
		t.Error(info.Mode())
	}
	if err := Backup(ctx, filepath.Join(dir, "a.db"), filepath.Join(dir, "a.db")); err == nil {
		t.Error("replaced the database")
	}
	if err := Backup(ctx, filepath.Join(dir, "missing.db"), to); err == nil {
		t.Error("backed up nothing")
	}
}
