// Package auth signs people in through an OpenID Connect provider, with a
// passkey, or either, and keeps them signed in with Butterbean's own session
// cookie.
//
// The provider is only needed at the moment of signing in. If it is down,
// existing sessions carry on.
package auth

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"

	"github.com/simonschneider/butterbean/internal/outbound"
	"github.com/simonschneider/butterbean/internal/passkey"
	"github.com/simonschneider/butterbean/internal/store"
)

const (
	sessionCookie = "butterbean_session"
	loginCookie   = "butterbean_login"
	loginTTL      = 10 * time.Minute
	callbackPath  = "/auth/callback"
)

// Config says how people can sign in.
type Config struct {
	PublicURL    *url.URL
	Issuer       string // of the OIDC provider, empty to do without
	ClientID     string
	ClientSecret string // empty for a public client; PKCE is always used
	SessionTTL   time.Duration

	Passkeys *passkey.Site // nil to do without
	// SetupCode is a secret that lets someone create the first account with a
	// passkey. Everyone else is invited.
	SetupCode string
}

// Auth serves the /auth/ routes and authenticates requests.
type Auth struct {
	cfg   Config
	store *store.Store
	// Notify wakes the devices of users who have something new to fetch.
	Notify func(userIDs []string)

	mu       sync.Mutex
	provider *oidc.Provider // nil until first needed
}

// New does not contact the provider, so the app can start before it does.
func New(cfg Config, st *store.Store) *Auth {
	return &Auth{cfg: cfg, store: st, Notify: func([]string) {}}
}

// Session is an authenticated request's identity.
type Session struct {
	User    store.User
	Expires time.Time
}

// Session returns store.ErrNotFound if the request isn't signed in.
func (a *Auth) Session(r *http.Request) (Session, error) {
	c, err := r.Cookie(sessionCookie)
	if err != nil {
		return Session{}, store.ErrNotFound
	}
	user, expires, err := a.store.Session(r.Context(), c.Value)
	return Session{User: user, Expires: expires}, err
}

// Register adds the /auth/ routes.
func (a *Auth) Register(mux *http.ServeMux) {
	if a.cfg.Issuer != "" {
		mux.HandleFunc("GET /auth/login", a.login)
		mux.HandleFunc("GET "+callbackPath, a.callback)
	}
	if a.cfg.Passkeys != nil {
		a.registerPasskeys(mux)
	}
	a.registerAgents(mux)
	mux.HandleFunc("GET /auth/options", a.options)
	mux.HandleFunc("POST /auth/logout", a.logout)
}

// pendingLogin ties the provider's answer to the browser that asked.
type pendingLogin struct {
	State    string `json:"state"`
	Nonce    string `json:"nonce"`
	Verifier string `json:"verifier"`
	Return   string `json:"return"`
}

func (a *Auth) login(w http.ResponseWriter, r *http.Request) {
	_, conf, err := a.client(r.Context())
	if err != nil {
		fail(w, http.StatusBadGateway, "The login provider can't be reached right now. Try again in a moment.", err)
		return
	}
	p := pendingLogin{State: rand.Text(), Nonce: rand.Text(), Verifier: oauth2.GenerateVerifier(), Return: safeReturn(r.URL.Query().Get("return"))}
	value, err := json.Marshal(p)
	if err != nil {
		fail(w, http.StatusInternalServerError, "Something went wrong.", err)
		return
	}
	a.setCookie(w, loginCookie, "/auth/", base64.RawURLEncoding.EncodeToString(value), loginTTL)
	http.Redirect(w, r, conf.AuthCodeURL(p.State, oidc.Nonce(p.Nonce), oauth2.S256ChallengeOption(p.Verifier)), http.StatusFound)
}

func (a *Auth) callback(w http.ResponseWriter, r *http.Request) {
	p, err := readPendingLogin(r)
	q := r.URL.Query()
	if err != nil || subtle.ConstantTimeCompare([]byte(q.Get("state")), []byte(p.State)) != 1 {
		fail(w, http.StatusBadRequest, "This login attempt has expired.", err)
		return
	}
	a.setCookie(w, loginCookie, "/auth/", "", -1)
	if e := q.Get("error"); e != "" {
		fail(w, http.StatusForbidden, "The login provider turned down the request.", fmt.Errorf("%s: %s", e, q.Get("error_description")))
		return
	}
	user, err := a.exchange(r.Context(), q.Get("code"), p)
	if err != nil {
		fail(w, http.StatusBadGateway, "The login could not be completed.", err)
		return
	}
	token, err := a.store.CreateSession(r.Context(), user.ID, a.cfg.SessionTTL)
	if err != nil {
		fail(w, http.StatusInternalServerError, "Something went wrong.", err)
		return
	}
	a.setSession(w, token)
	http.Redirect(w, r, p.Return, http.StatusFound)
}

// exchange trades the authorization code for a verified identity.
func (a *Auth) exchange(ctx context.Context, code string, p pendingLogin) (store.User, error) {
	provider, conf, err := a.client(ctx)
	if err != nil {
		return store.User{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	tokens, err := conf.Exchange(ctx, code, oauth2.VerifierOption(p.Verifier))
	if err != nil {
		return store.User{}, err
	}
	raw, ok := tokens.Extra("id_token").(string)
	if !ok {
		return store.User{}, errors.New("the provider sent no id_token")
	}
	idToken, err := provider.Verifier(&oidc.Config{ClientID: a.cfg.ClientID}).Verify(ctx, raw)
	if err != nil {
		return store.User{}, err
	}
	if subtle.ConstantTimeCompare([]byte(idToken.Nonce), []byte(p.Nonce)) != 1 {
		return store.User{}, errors.New("nonce mismatch")
	}
	var c profile
	if err := idToken.Claims(&c); err != nil {
		return store.User{}, err
	}
	if c.displayName() == "" {
		// Many providers only put profile claims in the userinfo response.
		info, err := provider.UserInfo(ctx, conf.TokenSource(ctx, tokens))
		if err != nil {
			return store.User{}, err
		}
		if info.Subject != idToken.Subject {
			return store.User{}, errors.New("userinfo is about someone else")
		}
		if err := info.Claims(&c); err != nil {
			return store.User{}, err
		}
	}
	name := c.displayName()
	if name == "" {
		name = "Unnamed"
	}
	return a.store.UpsertUser(ctx, idToken.Issuer, idToken.Subject, name, c.Email)
}

type profile struct {
	Name     string `json:"name"`
	Username string `json:"preferred_username"`
	Email    string `json:"email"`
}

func (p profile) displayName() string {
	for _, s := range []string{p.Name, p.Username, p.Email} {
		if s = strings.TrimSpace(s); s != "" {
			return s
		}
	}
	return ""
}

func (a *Auth) logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(sessionCookie); err == nil {
		if err := a.store.DeleteSession(r.Context(), c.Value); err != nil {
			fail(w, http.StatusInternalServerError, "Something went wrong.", err)
			return
		}
	}
	a.setCookie(w, sessionCookie, "/", "", -1)
	w.WriteHeader(http.StatusNoContent)
}

// client discovers the provider on first use, and again until that succeeds.
func (a *Auth) client(ctx context.Context) (*oidc.Provider, *oauth2.Config, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.provider == nil {
		// The provider keeps this context for fetching keys later, so it must
		// outlive the request. The client's timeout bounds each call instead.
		ctx = oidc.ClientContext(context.WithoutCancel(ctx), &http.Client{Timeout: 10 * time.Second, Transport: outbound.Default()})
		provider, err := oidc.NewProvider(ctx, a.cfg.Issuer)
		if err != nil {
			return nil, nil, err
		}
		a.provider = provider
	}
	return a.provider, &oauth2.Config{
		ClientID:     a.cfg.ClientID,
		ClientSecret: a.cfg.ClientSecret,
		Endpoint:     a.provider.Endpoint(),
		RedirectURL:  a.cfg.PublicURL.JoinPath(callbackPath).String(),
		Scopes:       []string{oidc.ScopeOpenID, "profile", "email"},
	}, nil
}

func (a *Auth) setSession(w http.ResponseWriter, token string) {
	a.setCookie(w, sessionCookie, "/", token, a.cfg.SessionTTL)
}

func (a *Auth) setCookie(w http.ResponseWriter, name, path, value string, ttl time.Duration) {
	c := &http.Cookie{
		Name: name, Value: value, Path: path,
		HttpOnly: true, Secure: a.cfg.PublicURL.Scheme == "https", SameSite: http.SameSiteLaxMode,
		MaxAge: int(ttl.Seconds()),
	}
	if ttl < 0 {
		c.MaxAge = -1
	}
	http.SetCookie(w, c)
}

func readPendingLogin(r *http.Request) (p pendingLogin, err error) {
	c, err := r.Cookie(loginCookie)
	if err != nil {
		return p, err
	}
	value, err := base64.RawURLEncoding.DecodeString(c.Value)
	if err != nil {
		return p, err
	}
	if err := json.Unmarshal(value, &p); err != nil {
		return p, err
	}
	if p.State == "" {
		return p, errors.New("no state")
	}
	p.Return = safeReturn(p.Return)
	return p, nil
}

// safeReturn only lets a login end on a path of this site.
func safeReturn(path string) string {
	u, err := url.Parse(path)
	if err != nil || u.IsAbs() || u.Host != "" || !strings.HasPrefix(path, "/") ||
		strings.HasPrefix(path, "//") || strings.ContainsAny(path, "\\\r\n\t") {
		return "/"
	}
	return path
}

func fail(w http.ResponseWriter, status int, message string, err error) {
	slog.Warn("login failed", "reason", message, "err", err)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(status)
	io.WriteString(w, `<!doctype html><meta name="viewport" content="width=device-width"><title>Butterbean</title>`+
		`<h1>Couldn’t sign you in</h1><p>`+html.EscapeString(message)+`</p><p><a href="/">Back to Butterbean</a></p>`)
}
