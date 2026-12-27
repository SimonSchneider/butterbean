package auth

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/simonschneider/butterbean/internal/store"
)

// Agents sign in with OAuth 2.1, the way MCP clients expect it: they find out
// from the metadata where to go, register, send the user to the app's /connect
// screen, and trade the code they get for tokens.
//
// Anyone may register, as that only means saying one's name. Nothing is kept
// about it: the client's id is what it said. Only what the user agrees to on
// /connect gives access.

// AgentPath is where agents send their requests.
const AgentPath = "/mcp"

const (
	registerPath = "/auth/agents/register"
	tokenPath    = "/auth/agents/token"
	maxClient    = 4 << 10
)

// agentClient is what a program says about itself, and what its id contains.
type agentClient struct {
	Name         string   `json:"client_name"`
	RedirectURIs []string `json:"redirect_uris"`
}

func (a *Auth) registerAgents(mux *http.ServeMux) {
	for _, suffix := range []string{"", AgentPath} { // clients look in either place
		mux.HandleFunc("GET /.well-known/oauth-protected-resource"+suffix, a.resourceMetadata)
	}
	mux.HandleFunc("GET /.well-known/oauth-authorization-server", a.serverMetadata)
	mux.HandleFunc("POST "+registerPath, a.registerAgent)
	mux.HandleFunc("POST "+tokenPath, a.agentToken)
}

func (a *Auth) origin() string { return a.cfg.PublicURL.Scheme + "://" + a.cfg.PublicURL.Host }

func (a *Auth) resourceMetadata(w http.ResponseWriter, r *http.Request) {
	reply(w, http.StatusOK, map[string]any{
		"resource": a.origin() + AgentPath, "resource_name": "Butterbean",
		"authorization_servers": []string{a.origin()}, "bearer_methods_supported": []string{"header"},
	})
}

func (a *Auth) serverMetadata(w http.ResponseWriter, r *http.Request) {
	reply(w, http.StatusOK, map[string]any{
		"issuer":                                         a.origin(),
		"authorization_endpoint":                         a.origin() + "/connect",
		"token_endpoint":                                 a.origin() + tokenPath,
		"registration_endpoint":                          a.origin() + registerPath,
		"response_types_supported":                       []string{"code"},
		"grant_types_supported":                          []string{"authorization_code", "refresh_token"},
		"token_endpoint_auth_methods_supported":          []string{"none"},
		"code_challenge_methods_supported":               []string{"S256"},
		"authorization_response_iss_parameter_supported": true,
	})
}

func (a *Auth) registerAgent(w http.ResponseWriter, r *http.Request) {
	var c agentClient
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&c); err != nil {
		oauthError(w, "invalid_client_metadata", "the body isn't JSON")
		return
	}
	c.Name = cleanName(c.Name)
	if len(c.RedirectURIs) == 0 || slices.ContainsFunc(c.RedirectURIs, func(u string) bool { return parseRedirect(u) == nil }) {
		oauthError(w, "invalid_redirect_uri", "redirect_uris must be https addresses, or http on this computer")
		return
	}
	b, err := json.Marshal(c)
	if err != nil || len(b) > maxClient {
		oauthError(w, "invalid_client_metadata", "too long")
		return
	}
	reply(w, http.StatusCreated, map[string]any{
		"client_id": base64.RawURLEncoding.EncodeToString(b), "client_name": c.Name, "redirect_uris": c.RedirectURIs,
		"grant_types": []string{"authorization_code", "refresh_token"}, "response_types": []string{"code"}, "token_endpoint_auth_method": "none",
	})
}

func readClient(id string) (c agentClient, err error) {
	b, err := base64.RawURLEncoding.DecodeString(id)
	if err == nil && len(b) > maxClient {
		err = errors.New("too long")
	}
	if err == nil {
		err = json.Unmarshal(b, &c)
	}
	c.Name = cleanName(c.Name) // anyone can make up an id
	return c, err
}

// cleanName makes a name safe to show in a sentence.
func cleanName(name string) string {
	name = strings.Join(strings.Fields(strings.Map(func(r rune) rune {
		if unicode.IsPrint(r) || unicode.IsSpace(r) {
			return r
		}
		return -1
	}, name)), " ")
	if utf8.RuneCountInString(name) > 60 {
		name = string([]rune(name)[:60]) + "…"
	}
	if name == "" {
		return "An unnamed program"
	}
	return name
}

// parseRedirect returns nil for addresses that a code mustn't go to.
func parseRedirect(raw string) *url.URL {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || u.User != nil || u.Fragment != "" || u.Scheme != "https" && !(u.Scheme == "http" && isLocal(u)) {
		return nil
	}
	return u
}

func isLocal(u *url.URL) bool {
	ip := net.ParseIP(u.Hostname())
	return u.Hostname() == "localhost" || ip != nil && ip.IsLoopback()
}

func (c agentClient) allows(redirect string) bool {
	u := parseRedirect(redirect)
	return u != nil && slices.ContainsFunc(c.RedirectURIs, func(known string) bool {
		if known == redirect {
			return true
		}
		k := parseRedirect(known)
		// Programs on the user's computer listen on whatever port is free.
		return k != nil && k.Scheme == "http" && u.Scheme == "http" && k.Hostname() == u.Hostname() && k.Path == u.Path && k.RawQuery == u.RawQuery
	})
}

// AgentRequest is what the user is asked to allow.
type AgentRequest struct {
	Name string `json:"name"`
	// Host is where the answer goes, which says more than a name that anyone can use.
	Host string `json:"host"`
	// Local is true for a program on the user's own computer.
	Local bool `json:"local"`
	// Deny is where to go if the user says no.
	Deny string `json:"deny"`

	code     store.AgentCode
	redirect *url.URL
	state    string
}

// ReadAgentRequest reads the address that an agent sent the user to. Its error
// is for the user to read: without knowing that the redirect is right, it can't
// go back to the agent.
func (a *Auth) ReadAgentRequest(q url.Values) (AgentRequest, error) {
	client, err := readClient(q.Get("client_id"))
	redirect := q.Get("redirect_uri")
	if redirect == "" && len(client.RedirectURIs) == 1 {
		redirect = client.RedirectURIs[0]
	}
	if err != nil || !client.allows(redirect) {
		return AgentRequest{}, fmt.Errorf("%w: it isn't clear who is asking", store.ErrInvalid)
	}
	challenge, err := base64.RawURLEncoding.DecodeString(q.Get("code_challenge"))
	if q.Get("response_type") != "code" || q.Get("code_challenge_method") != "S256" || err != nil || len(challenge) != 32 {
		return AgentRequest{}, fmt.Errorf("%w: it takes a code challenge with S256", store.ErrInvalid)
	}
	if !a.isResource(q.Get("resource")) {
		return AgentRequest{}, fmt.Errorf("%w: it's meant for another server", store.ErrInvalid)
	}
	u := parseRedirect(redirect)
	out := AgentRequest{Name: client.Name, Host: u.Hostname(), Local: isLocal(u), redirect: u, state: q.Get("state"),
		code: store.AgentCode{Client: q.Get("client_id"), Name: client.Name, RedirectURI: redirect, Challenge: q.Get("code_challenge")}}
	out.Deny = a.back(out, "error", "access_denied")
	return out, nil
}

// AllowAgent returns where to send the user, with a code for the agent.
func (a *Auth) AllowAgent(r *http.Request, req AgentRequest, userID string) (string, error) {
	req.code.UserID = userID
	code, err := a.store.CreateAgentCode(r.Context(), req.code)
	return a.back(req, "code", code), err
}

func (a *Auth) back(req AgentRequest, name, value string) string {
	u := *req.redirect
	q := u.Query()
	q.Set(name, value)
	q.Set("iss", a.origin())
	if req.state != "" {
		q.Set("state", req.state)
	}
	u.RawQuery = q.Encode()
	return u.String()
}

func (a *Auth) isResource(resource string) bool {
	resource = strings.TrimSuffix(resource, "/")
	return resource == "" || resource == a.origin() || resource == a.origin()+AgentPath
}

func (a *Auth) agentToken(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	if err := r.ParseForm(); err != nil {
		oauthError(w, "invalid_request", "the body isn't a form")
		return
	}
	f := r.PostForm
	if !a.isResource(f.Get("resource")) {
		oauthError(w, "invalid_target", "this server has only "+a.origin()+AgentPath)
		return
	}
	var tokens store.AgentTokens
	var err error
	switch f.Get("grant_type") {
	case "authorization_code":
		redirect := f.Get("redirect_uri")
		if c, err := readClient(f.Get("client_id")); redirect == "" && err == nil && len(c.RedirectURIs) == 1 {
			redirect = c.RedirectURIs[0]
		}
		tokens, err = a.store.ConnectAgent(r.Context(), f.Get("code"), f.Get("client_id"), redirect, f.Get("code_verifier"))
	case "refresh_token":
		tokens, err = a.store.RefreshAgent(r.Context(), f.Get("refresh_token"), f.Get("client_id"))
	default:
		oauthError(w, "unsupported_grant_type", "")
		return
	}
	if errors.Is(err, store.ErrNotFound) {
		oauthError(w, "invalid_grant", "it has expired, was used already, or belongs to another client")
		return
	}
	if err != nil {
		slog.Error("agent token", "err", err)
		reply(w, http.StatusInternalServerError, map[string]string{"error": "server_error"})
		return
	}
	reply(w, http.StatusOK, map[string]any{
		"access_token": tokens.Access, "token_type": "Bearer", "expires_in": int(store.AgentAccessTTL.Seconds()), "refresh_token": tokens.Refresh,
	})
}

// AgentUser returns whose agent sent the request. If nobody's, it answers with
// where to sign in, and returns false.
func (a *Auth) AgentUser(w http.ResponseWriter, r *http.Request) (string, bool) {
	scheme, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
	err := store.ErrNotFound
	if token = strings.TrimSpace(token); strings.EqualFold(scheme, "Bearer") && token != "" {
		var user string
		if user, err = a.store.AgentUser(r.Context(), token); err == nil {
			return user, true
		}
	}
	if !errors.Is(err, store.ErrNotFound) {
		slog.Error("agent sign-in", "err", err)
		reply(w, http.StatusInternalServerError, map[string]string{"error": "server_error"})
		return "", false
	}
	challenge := `Bearer resource_metadata="` + a.origin() + `/.well-known/oauth-protected-resource` + AgentPath + `"`
	if token != "" {
		challenge += `, error="invalid_token"`
	}
	w.Header().Set("WWW-Authenticate", challenge)
	reply(w, http.StatusUnauthorized, map[string]string{"error": "invalid_token"})
	return "", false
}

func oauthError(w http.ResponseWriter, code, description string) {
	body := map[string]string{"error": code}
	if description != "" {
		body["error_description"] = description
	}
	reply(w, http.StatusBadRequest, body)
}

func reply(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil && !errors.Is(err, io.ErrClosedPipe) {
		slog.Debug("write response", "err", err)
	}
}
