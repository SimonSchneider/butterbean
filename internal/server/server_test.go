package server

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/simonschneider/butterbean/internal/auth"
	"github.com/simonschneider/butterbean/internal/offers"
	"github.com/simonschneider/butterbean/internal/oidctest"
	"github.com/simonschneider/butterbean/internal/store"
	"github.com/simonschneider/butterbean/internal/webimport"
)

type env struct {
	*testing.T
	url      string
	store    *store.Store
	provider *oidctest.Provider
	stop     func()
}

func newEnv(t *testing.T) *env { return newEnvWith(t, func(*auth.Config) {}) }

func newEnvWith(t *testing.T, change func(*auth.Config)) *env {
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	// Each needs the other's address, so start both with stand-in handlers.
	var provider, app http.Handler
	idp := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { provider.ServeHTTP(w, r) }))
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { app.ServeHTTP(w, r) }))
	p := oidctest.New(idp.URL, "butterbean", "s3cret")
	provider = p
	public, _ := url.Parse(srv.URL)
	ctx, stop := context.WithCancel(t.Context())
	cfg := auth.Config{PublicURL: public, Issuer: idp.URL, ClientID: "butterbean", ClientSecret: "s3cret", SessionTTL: time.Hour}
	change(&cfg)
	a := auth.New(cfg, st)
	app, err = New(ctx, st, a, offers.New(st, offers.NewClient(nil)), public, fstest.MapFS{
		"index.html":           {Data: []byte("<title>app</title>")},
		"assets/app-1.js":      {Data: []byte("js")},
		"manifest.webmanifest": {Data: []byte("{}")},
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { stop(); srv.Close(); idp.Close(); st.Close() })
	return &env{T: t, url: srv.URL, store: st, provider: p, stop: stop}
}

type client struct {
	env *env
	http.Client
	user store.User
}

func (e *env) anonymous() *client {
	jar, _ := cookiejar.New(nil)
	return &client{env: e, Client: http.Client{Jar: jar}}
}

// login goes through the whole OIDC flow, as a browser would.
func (e *env) login(name string) *client {
	e.Helper()
	c := e.anonymous()
	c.CheckRedirect = func(r *http.Request, _ []*http.Request) error {
		if strings.HasSuffix(r.URL.Path, "/authorize") {
			r.URL.RawQuery += "&user=" + url.QueryEscape(name)
		}
		return nil
	}
	res, err := c.Get(e.url + "/auth/login?return=/welcome")
	if err != nil {
		e.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != 200 || res.Request.URL.Path != "/welcome" {
		body, _ := io.ReadAll(res.Body)
		e.Fatalf("login ended at %s: %s %s", res.Request.URL, res.Status, body)
	}
	c.call("GET", "/api/me", nil, 200, &c.user)
	return c
}

func (c *client) call(method, path string, body any, wantStatus int, out any) {
	c.env.Helper()
	var r io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			c.env.Fatal(err)
		}
		r = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, c.env.url+path, r)
	if err != nil {
		c.env.Fatal(err)
	}
	res, err := c.Do(req)
	if err != nil {
		c.env.Fatal(err)
	}
	defer res.Body.Close()
	got, _ := io.ReadAll(res.Body)
	if res.StatusCode != wantStatus {
		c.env.Fatalf("%s %s: got %d %s, want %d", method, path, res.StatusCode, got, wantStatus)
	}
	if out != nil {
		if err := json.Unmarshal(got, out); err != nil {
			c.env.Fatalf("%s %s: %v in %s", method, path, err, got)
		}
	}
}

func (c *client) sync(ops ...map[string]any) store.SyncResponse {
	c.env.Helper()
	var res store.SyncResponse
	c.call("POST", "/api/sync", map[string]any{"user": c.user.ID, "device": c.user.Name, "ops": ops}, 200, &res)
	return res
}

func write(typ, scope, id, name string) map[string]any {
	return map[string]any{"type": typ, "scope": scope, "id": id, "create": scope == id, "fields": map[string]string{"name": name},
		"stamp": fmt.Sprintf("%012x0000-testtest", time.Now().UnixMilli())}
}

func TestLogin(t *testing.T) {
	for _, userInfo := range []bool{false, true} {
		t.Run(fmt.Sprintf("userinfo=%v", userInfo), func(t *testing.T) {
			e := newEnv(t)
			e.provider.ProfileInUserInfo = userInfo
			c := e.login("Anna")
			if c.user.Name != "Anna" || c.user.Email != "anna@example.com" {
				t.Fatalf("got %+v", c.user)
			}
			if again := e.login("Anna"); again.user.ID != c.user.ID {
				t.Fatal("a second login made a second user")
			}
			c.call("POST", "/auth/logout", nil, 204, nil)
			c.call("GET", "/api/me", nil, 401, nil)
		})
	}
}

func TestLoginNeedsTheSameBrowser(t *testing.T) {
	e := newEnv(t)
	attacker, victim := e.anonymous(), e.anonymous()
	var callback string
	attacker.CheckRedirect = func(r *http.Request, _ []*http.Request) error {
		if strings.HasSuffix(r.URL.Path, "/authorize") {
			r.URL.RawQuery += "&user=mallory"
		}
		if r.URL.Path == "/auth/callback" {
			callback = r.URL.String()
			return http.ErrUseLastResponse
		}
		return nil
	}
	if _, err := attacker.Get(e.url + "/auth/login"); err != nil {
		t.Fatal(err)
	}
	res, err := victim.Get(callback)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != 400 {
		t.Fatal("got", res.Status)
	}
	victim.call("GET", "/api/me", nil, 401, nil)
}

func TestLoginOnlyReturnsToThisSite(t *testing.T) {
	e := newEnv(t)
	for _, bad := range []string{"https://evil.example", "//evil.example", `/\evil.example`, "/\t/evil.example", "javascript:alert(1)"} {
		c := e.anonymous()
		var last string
		c.CheckRedirect = func(r *http.Request, _ []*http.Request) error {
			if strings.HasSuffix(r.URL.Path, "/authorize") {
				r.URL.RawQuery += "&user=anna"
			}
			last = r.URL.String()
			return nil
		}
		if _, err := c.Get(e.url + "/auth/login?return=" + url.QueryEscape(bad)); err != nil {
			t.Fatal(err)
		}
		if last != e.url+"/" {
			t.Errorf("return=%q ended at %s", bad, last)
		}
	}
}

func TestAPINeedsLogin(t *testing.T) {
	c := newEnv(t).anonymous()
	c.call("GET", "/api/me", nil, 401, nil)
	c.call("GET", "/api/events", nil, 401, nil)
	c.call("POST", "/api/sync", map[string]any{}, 401, nil)
	c.call("GET", "/api/scopes/list-aaa/sharing", nil, 401, nil)
	c.call("POST", "/api/invites/x/accept", nil, 401, nil)
}

func TestCrossSiteRequestsAreRefused(t *testing.T) {
	e := newEnv(t)
	c := e.login("Anna")
	req, _ := http.NewRequest("POST", e.url+"/auth/logout", nil)
	req.Header.Set("Origin", "https://evil.example")
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	res, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != 403 {
		t.Fatal("got", res.Status)
	}
	c.call("GET", "/api/me", nil, 200, nil)
}

func TestSyncRefusesAnotherUsersEdits(t *testing.T) {
	e := newEnv(t)
	a, b := e.login("Anna"), e.login("Bert")
	b.call("POST", "/api/sync", map[string]any{"user": a.user.ID, "ops": []any{write("list", "list-aaa", "list-aaa", "Food")}}, 409, nil)
	if res := b.sync(); len(res.Scopes) != 0 {
		t.Fatalf("got %+v", res.Scopes)
	}
}

func (c *client) listen(device string) <-chan string {
	c.env.Helper()
	res, err := c.Get(c.env.url + "/api/events?device=" + device)
	if err != nil {
		c.env.Fatal(err)
	}
	c.env.Cleanup(func() { res.Body.Close() })
	lines := make(chan string, 10)
	r := bufio.NewReader(res.Body)
	if first, err := r.ReadString('\n'); err != nil || !strings.HasPrefix(first, ":") {
		c.env.Fatalf("got %q, %v", first, err)
	}
	go func() {
		defer close(lines)
		for {
			line, err := r.ReadString('\n')
			if err != nil {
				return
			}
			if line == "data: sync\n" {
				lines <- line
			}
		}
	}()
	return lines
}

func wantEvent(t *testing.T, ch <-chan string, what string) {
	t.Helper()
	select {
	case _, ok := <-ch:
		if !ok {
			t.Fatal("stream ended while waiting for", what)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("no event for", what)
	}
}

func wantQuiet(t *testing.T, ch <-chan string, what string) {
	t.Helper()
	select {
	case <-ch:
		t.Fatal("unexpected event for", what)
	case <-time.After(50 * time.Millisecond):
	}
}

func TestSharingEndToEnd(t *testing.T) {
	e := newEnv(t)
	a, b := e.login("Anna"), e.login("Bert")
	annaSame, annaOther, bert := a.listen("Anna"), a.listen("tablet"), b.listen("phone")

	a.sync(write("list", "list-aaa", "list-aaa", "Food"))
	wantEvent(t, annaOther, "the user's other device")
	wantQuiet(t, annaSame, "the device that made the change")
	wantQuiet(t, bert, "a list that isn't shared")
	b.call("GET", "/api/scopes/list-aaa/sharing", nil, 404, nil)

	var invite struct{ Token string }
	a.call("POST", "/api/scopes/list-aaa/invites", map[string]string{"role": "editor"}, 201, &invite)
	var preview store.InvitePreview
	b.call("GET", "/api/invites/"+invite.Token, nil, 200, &preview)
	if preview.Name != "Food" || preview.InvitedBy != "Anna" {
		t.Errorf("got %+v", preview)
	}
	b.call("POST", "/api/invites/"+invite.Token+"/accept", nil, 200, nil)
	wantEvent(t, bert, "getting access")
	if res := b.sync(); len(res.Changes) != 1 || res.Scopes[0].Role != store.Editor {
		t.Fatalf("got %+v", res)
	}
	a.sync(write("listItem", "list-aaa", "item-milk", "Milk"))
	wantEvent(t, bert, "a change to a shared list")

	member := "/api/scopes/list-aaa/members/" + b.user.ID
	b.call("PUT", member, map[string]string{"role": "owner"}, 403, nil)
	a.call("PUT", member, map[string]string{"role": "boss"}, 400, nil)
	a.call("PUT", member, map[string]string{"role": "viewer"}, 204, nil)
	wantEvent(t, bert, "a new role")
	a.call("DELETE", member, nil, 204, nil)
	wantEvent(t, bert, "losing access")
	if res := b.sync(); len(res.Scopes) != 0 || len(res.Changes) != 0 {
		t.Fatalf("got %+v", res)
	}
	a.call("DELETE", "/api/scopes/list-aaa/members/"+a.user.ID, nil, 409, nil)

	// Live connections end when the server shuts down.
	e.stop()
	for range bert {
	}
}

func TestImportStaysOutOfTheServersNetwork(t *testing.T) {
	e := newEnv(t)
	body := map[string]string{"url": e.url + "/healthz"}
	e.anonymous().call("POST", "/api/import", body, 401, nil)
	var res apiError
	e.login("anna").call("POST", "/api/import", body, 422, &res)
	if res.Error != webimport.ErrUnreachable.Error() {
		t.Error(res.Error)
	}
}

func TestPhotos(t *testing.T) {
	e := newEnv(t)
	anna := e.login("anna")
	send := func(c *client, method, path, body string) (*http.Response, string) {
		req, _ := http.NewRequest(method, e.url+path, strings.NewReader(body))
		res, err := c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res, string(b)
	}
	png := "\x89PNG\r\n\x1a\n and so on"
	for _, tt := range []struct {
		c          *client
		path, body string
		want       int
	}{
		{e.anonymous(), "/api/photos/photo-0001", png, 401},
		{anna, "/api/photos/photo-0001", png, 204},
		{anna, "/api/photos/photo-0001", png, 204},
		{anna, "/api/photos/photo-0002", "<svg onload=alert(1)>", 400},
		{anna, "/api/photos/photo-0002", png + strings.Repeat("x", maxPhoto), 400},
	} {
		if res, body := send(tt.c, "PUT", tt.path, tt.body); res.StatusCode != tt.want {
			t.Errorf("PUT %s: %s %s, want %d", tt.path, res.Status, body, tt.want)
		}
	}
	res, body := send(anna, "GET", "/api/photos/photo-0001", "")
	if body != png || res.Header.Get("Content-Type") != "image/png" || res.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Errorf("%q %v", body, res.Header)
	}
	if res, _ := send(e.anonymous(), "GET", "/api/photos/photo-0001", ""); res.StatusCode != 401 {
		t.Error(res.Status)
	}
	if res, _ := send(anna, "GET", "/api/photos/photo-0002", ""); res.StatusCode != 404 {
		t.Error(res.Status)
	}
	anna.call("POST", "/api/import/photo", map[string]string{"url": e.url + "/x.png"}, 422, nil)
}

func TestStaticFiles(t *testing.T) {
	e := newEnv(t)
	for path, want := range map[string]struct {
		status      int
		cache, body string
	}{
		"/":                  {200, "no-cache", "<title>app</title>"},
		"/index.html":        {200, "no-cache", "<title>app</title>"},
		"/lists/abc":         {200, "no-cache", "<title>app</title>"},
		"/assets/app-1.js":   {200, "public, max-age=31536000, immutable", "js"},
		"/assets/app-old.js": {404, "no-cache", "404 page not found\n"},
		"/api/nope":          {404, "", `{"error":"not found"}` + "\n"},
	} {
		res, err := http.Get(e.url + path)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(res.Body)
		if res.StatusCode != want.status || res.Header.Get("Cache-Control") != want.cache || string(body) != want.body {
			t.Errorf("%s: got %d %q %q", path, res.StatusCode, res.Header.Get("Cache-Control"), body)
		}
		if policy := res.Header.Get("Content-Security-Policy"); !strings.Contains(policy, "default-src 'self'; img-src 'self' data: blob: https://") {
			t.Errorf("%s: unexpected content security policy %q", path, policy)
		}
	}
}
