package app

import (
	"net/url"
	"path/filepath"
	"strings"
	"testing"

	"github.com/simonschneider/butterbean/internal/auth"
	"github.com/simonschneider/butterbean/internal/passkey"
	"github.com/simonschneider/butterbean/internal/store"
)

func TestRecover(t *testing.T) {
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	for subject, name := range map[string]string{"1": "Anna", "2": "Anna", "3": "Bert"} {
		if _, err := st.UpsertUser(t.Context(), "https://id.example.com", subject, name, ""); err != nil {
			t.Fatal(err)
		}
	}
	cfg := Config{Auth: auth.Config{PublicURL: &url.URL{Scheme: "https", Host: "food.example.com"}}}
	if _, err := Recover(t.Context(), cfg, st, "Bert"); err == nil {
		t.Error("made a link without passkeys")
	}
	cfg.Auth.Passkeys = &passkey.Site{}
	if text, err := Recover(t.Context(), cfg, st, "bert"); err != nil || !strings.Contains(text, "https://food.example.com/passkey/") {
		t.Error(text, err)
	}
	for who, want := range map[string]string{"Anna": "several people", "Carl": "nobody"} {
		if _, err := Recover(t.Context(), cfg, st, who); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: %v", who, err)
		}
	}
}
