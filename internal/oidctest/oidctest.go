// Package oidctest is a tiny OpenID Connect provider for tests and local
// development. It lets anyone sign in as anyone: never expose it.
package oidctest

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"html/template"
	"math/big"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// Provider is an http.Handler serving one client.
type Provider struct {
	issuer   string
	clientID string
	secret   string
	key      *rsa.PrivateKey

	// ProfileInUserInfo leaves the profile claims out of the ID token.
	ProfileInUserInfo bool

	mu     sync.Mutex
	codes  map[string]grant
	tokens map[string]string // access token to username
}

type grant struct {
	user, nonce, challenge, redirectURI string
}

// New creates a provider that is reachable at issuer.
func New(issuer, clientID, secret string) *Provider {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		panic(err)
	}
	return &Provider{issuer: issuer, clientID: clientID, secret: secret, key: key, codes: map[string]grant{}, tokens: map[string]string{}}
}

func (p *Provider) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case "/.well-known/openid-configuration":
		writeJSON(w, map[string]any{
			"issuer":                                p.issuer,
			"authorization_endpoint":                p.issuer + "/authorize",
			"token_endpoint":                        p.issuer + "/token",
			"userinfo_endpoint":                     p.issuer + "/userinfo",
			"jwks_uri":                              p.issuer + "/jwks",
			"response_types_supported":              []string{"code"},
			"subject_types_supported":               []string{"public"},
			"id_token_signing_alg_values_supported": []string{"RS256"},
		})
	case "/jwks":
		writeJSON(w, map[string]any{"keys": []any{map[string]string{
			"kty": "RSA", "alg": "RS256", "use": "sig", "kid": "test",
			"n": b64(p.key.N.Bytes()), "e": b64(big.NewInt(int64(p.key.E)).Bytes()),
		}}})
	case "/authorize":
		p.authorize(w, r)
	case "/token":
		p.token(w, r)
	case "/userinfo":
		p.mu.Lock()
		user, ok := p.tokens[strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")]
		p.mu.Unlock()
		if !ok {
			http.Error(w, "bad token", http.StatusUnauthorized)
			return
		}
		writeJSON(w, addProfile(map[string]any{"sub": subject(user)}, user))
	default:
		http.NotFound(w, r)
	}
}

var loginPage = template.Must(template.New("").Parse(`<!doctype html>
<meta name="viewport" content="width=device-width"><title>Development login</title>
<h1>Development login</h1>
<form>{{range $k, $v := .}}<input type="hidden" name="{{$k}}" value="{{index $v 0}}">{{end}}
<label>Name <input name="user" autofocus required></label> <button>Sign in</button></form>`))

// authorize asks who to be, unless the request already has a user parameter.
func (p *Provider) authorize(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if q.Get("client_id") != p.clientID || q.Get("code_challenge_method") != "S256" || q.Get("response_type") != "code" {
		http.Error(w, "bad authorization request", http.StatusBadRequest)
		return
	}
	user := strings.TrimSpace(q.Get("user"))
	if user == "" {
		loginPage.Execute(w, q)
		return
	}
	code := rand.Text()
	p.mu.Lock()
	p.codes[code] = grant{user: user, nonce: q.Get("nonce"), challenge: q.Get("code_challenge"), redirectURI: q.Get("redirect_uri")}
	p.mu.Unlock()
	http.Redirect(w, r, q.Get("redirect_uri")+"?"+url.Values{"code": {code}, "state": {q.Get("state")}}.Encode(), http.StatusFound)
}

func (p *Provider) token(w http.ResponseWriter, r *http.Request) {
	id, secret, ok := r.BasicAuth()
	if !ok {
		id, secret = r.PostFormValue("client_id"), r.PostFormValue("client_secret")
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	g, found := p.codes[r.PostFormValue("code")]
	delete(p.codes, r.PostFormValue("code"))
	challenge := sha256.Sum256([]byte(r.PostFormValue("code_verifier")))
	if id != p.clientID || secret != p.secret || !found || b64(challenge[:]) != g.challenge || r.PostFormValue("redirect_uri") != g.redirectURI {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		json.NewEncoder(w).Encode(map[string]string{"error": "invalid_grant"})
		return
	}
	now := time.Now()
	claims := map[string]any{"iss": p.issuer, "aud": p.clientID, "sub": subject(g.user), "nonce": g.nonce, "iat": now.Unix(), "exp": now.Add(time.Hour).Unix()}
	if !p.ProfileInUserInfo {
		addProfile(claims, g.user)
	}
	access := rand.Text()
	p.tokens[access] = g.user
	writeJSON(w, map[string]any{"access_token": access, "token_type": "Bearer", "expires_in": 3600, "id_token": p.sign(claims)})
}

func (p *Provider) sign(claims map[string]any) string {
	body, err := json.Marshal(claims)
	if err != nil {
		panic(err)
	}
	input := b64([]byte(`{"alg":"RS256","kid":"test","typ":"JWT"}`)) + "." + b64(body)
	sum := sha256.Sum256([]byte(input))
	sig, err := rsa.SignPKCS1v15(rand.Reader, p.key, crypto.SHA256, sum[:])
	if err != nil {
		panic(err)
	}
	return input + "." + b64(sig)
}

func subject(user string) string { return "sub-" + strings.ToLower(user) }

func addProfile(claims map[string]any, user string) map[string]any {
	claims["name"] = user
	claims["email"] = strings.ToLower(user) + "@example.com"
	return claims
}

func b64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}
