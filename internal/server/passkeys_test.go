package server

import (
	"testing"

	"github.com/simonschneider/butterbean/internal/auth"
	"github.com/simonschneider/butterbean/internal/passkey"
	"github.com/simonschneider/butterbean/internal/passkeytest"
	"github.com/simonschneider/butterbean/internal/store"
)

const setupCode = "correct horse battery"

func newPasskeyEnv(t *testing.T, provider bool) (*env, passkey.Site) {
	var site passkey.Site
	e := newEnvWith(t, func(c *auth.Config) {
		site = passkey.Site{ID: "127.0.0.1", Origin: c.PublicURL.String()}
		c.Passkeys, c.SetupCode = &site, setupCode
		if !provider {
			c.Issuer = ""
		}
	})
	return e, site
}

type body = map[string]string

type challenged struct {
	Challenge string
	User      store.User
	Known     []string
}

type created struct {
	passkey.Created
	Name string `json:"name"`
}

// create makes a passkey, with an entitlement as the web app sends it.
func (c *client) create(d *passkeytest.Device, by body) (joined struct{ Scope, Type string }) {
	c.env.Helper()
	var ch challenged
	c.call("POST", "/auth/passkeys/challenge", by, 200, &ch)
	d.User = ch.User.ID
	c.call("POST", "/auth/passkeys", created{d.Create(ch.Challenge), "Phone"}, 200, &joined)
	c.call("GET", "/api/me", nil, 200, &c.user)
	return joined
}

func (c *client) signIn(d *passkeytest.Device, want int) {
	c.env.Helper()
	var ch challenged
	c.call("POST", "/auth/passkeys/signin/challenge", nil, 200, &ch)
	c.call("POST", "/auth/passkeys/signin", d.Use(ch.Challenge), want, nil)
}

func (c *client) invite(scope string) string {
	c.env.Helper()
	var out struct{ Token string }
	c.call("POST", "/api/scopes/"+scope+"/invites", body{"role": "editor"}, 201, &out)
	return out.Token
}

func TestPasskeyAccounts(t *testing.T) {
	e, site := newPasskeyEnv(t, false)
	phone := passkeytest.New(site)
	anna := e.anonymous()
	var options struct{ Provider, Passkeys, Setup bool }
	anna.call("GET", "/auth/options", nil, 200, &options)
	if options.Provider || !options.Passkeys || !options.Setup {
		t.Fatalf("got %+v", options)
	}

	// The first account takes the setup code, and works once.
	anna.call("POST", "/auth/passkeys/challenge", body{"setup": "wrong", "name": "Anna"}, 422, nil)
	anna.call("POST", "/auth/passkeys/challenge", body{"setup": setupCode, "name": "  "}, 400, nil)
	anna.call("POST", "/auth/passkeys/challenge", body{"name": "Anna"}, 401, nil)
	var late challenged
	e.anonymous().call("POST", "/auth/passkeys/challenge", body{"setup": setupCode, "name": "Mallory"}, 200, &late)
	anna.create(phone, body{"setup": setupCode, "name": " Anna "})
	if anna.user.Name != "Anna" {
		t.Fatalf("got %+v", anna.user)
	}
	e.anonymous().call("POST", "/auth/passkeys", created{passkeytest.New(site).Create(late.Challenge), ""}, 422, nil)
	e.anonymous().call("POST", "/auth/passkeys/challenge", body{"setup": setupCode, "name": "Mallory"}, 404, nil)
	anna.call("GET", "/auth/options", nil, 200, &options)
	if options.Setup {
		t.Error("setup is still open")
	}
	e.anonymous().call("GET", "/auth/login", nil, 404, nil) // there's no provider

	// Signing in takes the passkey.
	again := e.anonymous()
	again.signIn(phone, 200)
	again.call("GET", "/api/me", nil, 200, &again.user)
	if again.user != anna.user {
		t.Errorf("got %+v, want %+v", again.user, anna.user)
	}
	e.anonymous().signIn(passkeytest.New(site), 422)
	thief := passkeytest.New(site)
	thief.ID = phone.ID
	e.anonymous().signIn(thief, 422)

	// An answer works once.
	var ch challenged
	again.call("POST", "/auth/passkeys/signin/challenge", nil, 200, &ch)
	answer := phone.Use(ch.Challenge)
	e.anonymous().call("POST", "/auth/passkeys/signin", answer, 200, nil)
	e.anonymous().call("POST", "/auth/passkeys/signin", answer, 422, nil)

	// An invitation makes one account, and lets it in.
	anna.sync(write("list", "list-aaa", "list-aaa", "Food"))
	events := anna.listen("tablet")
	token := anna.invite("list-aaa")
	bert := e.anonymous()
	var preview store.InvitePreview
	bert.call("GET", "/auth/invites/"+token, nil, 200, &preview)
	if preview.Name != "Food" || preview.InvitedBy != "Anna" {
		t.Errorf("got %+v", preview)
	}
	e.anonymous().call("POST", "/auth/passkeys/challenge", body{"invite": token, "name": "Carl"}, 200, &late)
	if joined := bert.create(passkeytest.New(site), body{"invite": token, "name": "Bert"}); joined.Scope != "list-aaa" || joined.Type != "list" {
		t.Errorf("got %+v", joined)
	}
	wantEvent(t, events, "someone joining")
	if res := bert.sync(); len(res.Scopes) != 1 || res.Scopes[0].Role != store.Editor {
		t.Errorf("got %+v", res.Scopes)
	}
	e.anonymous().call("POST", "/auth/passkeys", created{passkeytest.New(site).Create(late.Challenge), ""}, 422, nil)
	e.anonymous().call("GET", "/auth/invites/"+token, nil, 404, nil)
	e.anonymous().call("POST", "/auth/passkeys/challenge", body{"invite": "made up", "name": "Carl"}, 404, nil)
}

func TestPasskeysOfAnAccount(t *testing.T) {
	e, site := newPasskeyEnv(t, false)
	phone, laptop, tablet := passkeytest.New(site), passkeytest.New(site), passkeytest.New(site)
	anna := e.anonymous()
	anna.create(phone, body{"setup": setupCode, "name": "Anna"})
	list := func(want int) (out []store.Passkey) {
		t.Helper()
		anna.call("GET", "/auth/passkeys", nil, 200, &out)
		if len(out) != want {
			t.Fatalf("got %+v, want %d", out, want)
		}
		return out
	}
	path := func(d *passkeytest.Device) string { return "/auth/passkeys/" + d.ID.String() }
	list(1)
	anna.call("DELETE", path(phone), nil, 422, nil)
	list(1)

	// Another one, on a device that's signed in.
	anna.create(laptop, body{})
	list(2)
	var ch challenged
	anna.call("POST", "/auth/passkeys/challenge", body{}, 200, &ch)
	if len(ch.Known) != 2 {
		t.Errorf("got %+v", ch)
	}
	e.anonymous().call("POST", "/auth/passkeys", created{tablet.Create(ch.Challenge), ""}, 422, nil) // by someone else
	anna.call("POST", "/auth/passkeys/challenge", body{}, 200, &ch)
	anna.call("POST", "/auth/passkeys", created{laptop.Create(ch.Challenge), ""}, 400, nil) // it exists

	// And one on a device that isn't, by a link that works once.
	var link struct{ Token string }
	e.anonymous().call("POST", "/auth/links", nil, 401, nil)
	anna.call("POST", "/auth/links", nil, 200, &link)
	other := e.anonymous()
	other.call("GET", "/auth/links/"+link.Token, nil, 200, nil)
	other.create(tablet, body{"link": link.Token})
	if other.user != anna.user {
		t.Errorf("got %+v, want %+v", other.user, anna.user)
	}
	e.anonymous().call("GET", "/auth/links/"+link.Token, nil, 404, nil)
	e.anonymous().call("POST", "/auth/passkeys/challenge", body{"link": link.Token}, 404, nil)
	list(3)

	// Removing one signs out what used it, and nothing else. A link that it
	// made just before is no way back in.
	other.call("POST", "/auth/links", nil, 200, &link)
	anna.call("DELETE", path(tablet), nil, 204, nil)
	other.call("GET", "/api/me", nil, 401, nil)
	other.call("GET", "/auth/links/"+link.Token, nil, 404, nil)
	other.signIn(tablet, 422)
	list(2)

	// Other people's passkeys are out of reach.
	anna.sync(write("list", "list-aaa", "list-aaa", "Food"))
	bert, berts := e.anonymous(), passkeytest.New(site)
	bert.create(berts, body{"invite": anna.invite("list-aaa"), "name": "Bert"})
	bert.call("DELETE", path(phone), nil, 404, nil)
	e.anonymous().call("DELETE", path(phone), nil, 401, nil)
	e.anonymous().call("GET", "/auth/passkeys", nil, 401, nil)
	// A passkey only signs in the user it was made for.
	berts.User = anna.user.ID
	e.anonymous().signIn(berts, 422)
}

func TestPasskeysNextToAProvider(t *testing.T) {
	e, site := newPasskeyEnv(t, true)
	anna := e.login("Anna")
	id := anna.user.ID
	phone := passkeytest.New(site)
	anna.create(phone, body{})
	again := e.anonymous()
	again.signIn(phone, 200)
	again.call("GET", "/api/me", nil, 200, &again.user)
	if again.user.ID != id || again.user.Email != "anna@example.com" {
		t.Errorf("got %+v", again.user)
	}
	// The provider still lets them in, so this isn't the only way.
	anna.call("DELETE", "/auth/passkeys/"+phone.ID.String(), nil, 204, nil)
	anna.call("GET", "/api/me", nil, 200, nil)
}

func TestPasskeysAreOffByDefault(t *testing.T) {
	c := newEnv(t).anonymous()
	var options struct{ Provider, Passkeys, Setup bool }
	c.call("GET", "/auth/options", nil, 200, &options)
	if !options.Provider || options.Passkeys || options.Setup {
		t.Errorf("got %+v", options)
	}
	c.call("POST", "/auth/passkeys/signin/challenge", nil, 404, nil)
}
