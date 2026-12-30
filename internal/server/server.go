// Package server is the HTTP interface: the JSON API, live updates and the
// web app's files.
package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/simonschneider/butterbean/internal/auth"
	"github.com/simonschneider/butterbean/internal/mcp"
	"github.com/simonschneider/butterbean/internal/offers"
	"github.com/simonschneider/butterbean/internal/store"
	"github.com/simonschneider/butterbean/internal/webimport"
)

const (
	maxBody   = 8 << 20
	maxPhoto  = 3 << 20 // devices make photos much smaller than this
	heartbeat = 25 * time.Second
)

// Server handles all requests.
type Server struct {
	store  *store.Store
	auth   *auth.Auth
	offers *offers.Service
	hub    *hub
	web    *webimport.Importer
	done   context.Context
}

// New builds the handler. Live update connections end when done is cancelled,
// so that they don't hold up a shutdown.
func New(done context.Context, st *store.Store, a *auth.Auth, of *offers.Service, publicURL *url.URL, webApp fs.FS) (http.Handler, error) {
	s := &Server{store: st, auth: a, offers: of, hub: newHub(), web: webimport.New(), done: done}
	a.Notify = func(users []string) { s.hub.notify(users, "") }
	mux := http.NewServeMux()
	a.Register(mux)
	mux.HandleFunc("GET /healthz", s.health)
	mux.HandleFunc("GET /api/me", s.signedIn(s.me))
	mux.HandleFunc("GET /api/events", s.signedIn(s.events))
	mux.HandleFunc("POST /api/sync", s.signedIn(s.sync))
	mux.HandleFunc("GET /api/scopes/{scope}/sharing", s.signedIn(s.sharing))
	mux.HandleFunc("POST /api/scopes/{scope}/invites", s.signedIn(s.createInvite))
	mux.HandleFunc("DELETE /api/scopes/{scope}/invites/{invite}", s.signedIn(s.deleteInvite))
	mux.HandleFunc("PUT /api/scopes/{scope}/members/{member}", s.signedIn(s.setMemberRole))
	mux.HandleFunc("DELETE /api/scopes/{scope}/members/{member}", s.signedIn(s.removeMember))
	mux.HandleFunc("PUT /api/scopes/{scope}/households/{household}", s.signedIn(s.shareWithHousehold))
	mux.HandleFunc("DELETE /api/scopes/{scope}/households/{household}", s.signedIn(s.unshareWithHousehold))
	mux.HandleFunc("GET /api/invites/{token}", s.signedIn(s.previewInvite))
	mux.HandleFunc("POST /api/invites/{token}/accept", s.signedIn(s.acceptInvite))
	mux.HandleFunc("GET /api/photos/{id}", s.signedIn(s.photo))
	mux.HandleFunc("PUT /api/photos/{id}", s.signedIn(s.addPhoto))
	mux.HandleFunc("POST /api/import", s.signedIn(s.importRecipe))
	mux.HandleFunc("GET /api/chains/{chain}/branches", s.signedIn(s.branches))
	mux.HandleFunc("GET /api/chains/{chain}/branches/{branch}/offers", s.signedIn(s.branchOffers))
	mux.HandleFunc("GET /api/prices", s.signedIn(s.prices))
	mux.HandleFunc("POST /api/import/photo", s.signedIn(s.importPhoto))
	mux.HandleFunc("GET /api/agents", s.signedIn(s.listAgents))
	mux.HandleFunc("DELETE /api/agents/{id}", s.signedIn(s.removeAgent))
	mux.HandleFunc("GET /api/agents/request", s.signedIn(s.agentRequest))
	mux.HandleFunc("POST /api/agents/request", s.signedIn(s.allowAgent))
	s.registerBackups(mux)
	recipes := mcp.ForRecipes(st, func(users []string) { s.hub.notify(users, "") })
	mux.HandleFunc(auth.AgentPath, func(w http.ResponseWriter, r *http.Request) {
		if user, ok := a.AgentUser(w, r); ok {
			w.Header().Set("Cache-Control", "no-store")
			recipes.Serve(w, r, user)
		}
	})
	for _, unknown := range []string{"/api/", "/auth/"} {
		mux.HandleFunc(unknown, func(w http.ResponseWriter, r *http.Request) { writeError(w, store.ErrNotFound) })
	}
	mux.Handle("/", staticFiles(webApp))

	csrf := http.NewCrossOriginProtection()
	if err := csrf.AddTrustedOrigin(publicURL.Scheme + "://" + publicURL.Host); err != nil {
		return nil, err
	}
	return securityHeaders(csrf.Handler(mux)), nil
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob: "+strings.Join(offers.ImageSources, " ")+"; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		next.ServeHTTP(w, r)
	})
}

func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	if err := s.store.Ping(r.Context()); err != nil {
		writeError(w, err)
		return
	}
	io.WriteString(w, "ok\n")
}

type handler func(w http.ResponseWriter, r *http.Request, session auth.Session) error

func (s *Server) signedIn(h handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		session, err := s.auth.Session(r)
		if errors.Is(err, store.ErrNotFound) {
			writeJSON(w, http.StatusUnauthorized, apiError{"not signed in"})
			return
		}
		if err == nil {
			err = h(w, r, session)
		}
		if err != nil {
			writeError(w, err)
		}
	}
}

func (s *Server) me(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	writeJSON(w, http.StatusOK, session.User)
	return nil
}

func (s *Server) sync(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	var req struct {
		User   string `json:"user"`
		Device string `json:"device"`
		store.SyncRequest
	}
	if err := readJSON(w, r, &req); err != nil {
		return err
	}
	if req.User != session.User.ID {
		// Someone else signed in on this device. Their session must not upload
		// the previous person's edits.
		writeJSON(w, http.StatusConflict, apiError{"signed in as someone else"})
		return nil
	}
	res, affected, err := s.store.Sync(r.Context(), session.User.ID, req.SyncRequest)
	if err != nil {
		return err
	}
	s.hub.notify(affected, req.Device)
	writeJSON(w, http.StatusOK, res)
	return nil
}

// events is a stream of server-sent events, each meaning "sync now".
func (s *Server) events(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	sub, unsubscribe := s.hub.subscribe(session.User.ID, r.URL.Query().Get("device"))
	defer unsubscribe()
	ctx, cancel := context.WithDeadline(r.Context(), session.Expires)
	defer cancel()

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("X-Accel-Buffering", "no") // nginx would hold events back
	rc := http.NewResponseController(w)
	rc.SetReadDeadline(time.Time{}) // the server's ReadTimeout would end the stream
	send := func(text string) bool {
		rc.SetWriteDeadline(time.Now().Add(10 * time.Second))
		_, err := io.WriteString(w, text)
		return err == nil && rc.Flush() == nil
	}
	ping := time.NewTicker(heartbeat)
	defer ping.Stop()
	ok := send(": connected\n\n")
	for ok {
		select {
		case <-sub.wake:
			ok = send("data: sync\n\n")
		case <-ping.C:
			// A named event rather than a comment, so that the web app can
			// notice when a connection has silently died.
			ok = send("event: ping\ndata:\n\n")
		case <-ctx.Done():
			return nil
		case <-s.done.Done():
			return nil
		}
	}
	return nil
}

func (s *Server) sharing(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	out, err := s.store.Sharing(r.Context(), session.User.ID, r.PathValue("scope"))
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

type roleRequest struct {
	Role store.Role `json:"role"`
}

func (s *Server) createInvite(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	var req roleRequest
	if err := readJSON(w, r, &req); err != nil {
		return err
	}
	token, err := s.store.CreateInvite(r.Context(), session.User.ID, r.PathValue("scope"), req.Role)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusCreated, map[string]string{"token": token})
	return nil
}

func (s *Server) deleteInvite(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	if err := s.store.DeleteInvite(r.Context(), session.User.ID, r.PathValue("scope"), r.PathValue("invite")); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Server) setMemberRole(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	var req roleRequest
	if err := readJSON(w, r, &req); err != nil {
		return err
	}
	return s.accessChanged(w)(s.store.SetMemberRole(r.Context(), session.User.ID, r.PathValue("scope"), r.PathValue("member"), req.Role))
}

func (s *Server) removeMember(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	return s.accessChanged(w)(s.store.RemoveMember(r.Context(), session.User.ID, r.PathValue("scope"), r.PathValue("member")))
}

func (s *Server) shareWithHousehold(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	var req roleRequest
	if err := readJSON(w, r, &req); err != nil {
		return err
	}
	return s.accessChanged(w)(s.store.ShareWithHousehold(r.Context(), session.User.ID, r.PathValue("scope"), r.PathValue("household"), req.Role))
}

func (s *Server) unshareWithHousehold(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	return s.accessChanged(w)(s.store.UnshareWithHousehold(r.Context(), session.User.ID, r.PathValue("scope"), r.PathValue("household")))
}

func (s *Server) accessChanged(w http.ResponseWriter) func(affected []string, err error) error {
	return func(affected []string, err error) error {
		if err != nil {
			return err
		}
		s.hub.notify(affected, "")
		w.WriteHeader(http.StatusNoContent)
		return nil
	}
}

func (s *Server) previewInvite(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	p, err := s.store.PreviewInvite(r.Context(), r.PathValue("token"))
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, p)
	return nil
}

func (s *Server) acceptInvite(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	p, affected, err := s.store.AcceptInvite(r.Context(), session.User.ID, r.PathValue("token"))
	if err != nil {
		return err
	}
	s.hub.notify(affected, "")
	writeJSON(w, http.StatusOK, p)
	return nil
}

func (s *Server) photo(w http.ResponseWriter, r *http.Request, _ auth.Session) error {
	p, err := s.store.Photo(r.Context(), r.PathValue("id"))
	if err != nil {
		return err
	}
	writePhoto(w, p)
	return nil
}

func (s *Server) addPhoto(w http.ResponseWriter, r *http.Request, _ auth.Session) error {
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxPhoto))
	if err != nil {
		return fmt.Errorf("%w: %v", store.ErrInvalid, err)
	}
	p := store.Photo{Type: webimport.PhotoType(data), Data: data}
	if p.Type == "" {
		return fmt.Errorf("%w: not a photo", store.ErrInvalid)
	}
	affected, err := s.store.AddPhoto(r.Context(), r.PathValue("id"), p)
	if err != nil {
		return err
	}
	s.hub.notify(affected, "")
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func writePhoto(w http.ResponseWriter, p store.Photo) {
	w.Header().Set("Content-Type", p.Type)
	w.Header().Set("Content-Length", strconv.Itoa(len(p.Data)))
	w.Write(p.Data)
}

type importRequest struct {
	URL string `json:"url"`
}

// importRecipe reads a recipe from a website. It saves nothing: the web app
// does that, like with every other recipe.
func (s *Server) importRecipe(w http.ResponseWriter, r *http.Request, _ auth.Session) error {
	var req importRequest
	if err := readJSON(w, r, &req); err != nil {
		return err
	}
	recipe, err := s.web.Import(r.Context(), req.URL)
	if err != nil {
		return importFailed(w, err)
	}
	writeJSON(w, http.StatusOK, recipe)
	return nil
}

// importPhoto passes on a photo from a website, which the browser wouldn't let
// the web app read. The app makes it smaller and then adds it like any other.
func (s *Server) importPhoto(w http.ResponseWriter, r *http.Request, _ auth.Session) error {
	var req importRequest
	if err := readJSON(w, r, &req); err != nil {
		return err
	}
	data, contentType, err := s.web.Photo(r.Context(), req.URL)
	if err != nil {
		return importFailed(w, err)
	}
	writePhoto(w, store.Photo{Type: contentType, Data: data})
	return nil
}

func importFailed(w http.ResponseWriter, err error) error {
	for _, expected := range []error{webimport.ErrAddress, webimport.ErrUnreachable, webimport.ErrRefused, webimport.ErrNoRecipe, webimport.ErrNoPhoto} {
		if errors.Is(err, expected) {
			writeJSON(w, http.StatusUnprocessableEntity, apiError{err.Error()})
			return nil
		}
	}
	return err
}

func (s *Server) branches(w http.ResponseWriter, r *http.Request, _ auth.Session) error {
	out, err := s.offers.Branches(r.Context(), r.PathValue("chain"))
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) branchOffers(w http.ResponseWriter, r *http.Request, _ auth.Session) error {
	out, err := s.offers.Offers(r.Context(), r.PathValue("chain"), r.PathValue("branch"))
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

// prices answers for up to 100 names, given as ?name=…&name=…
func (s *Server) prices(w http.ResponseWriter, r *http.Request, _ auth.Session) error {
	names := r.URL.Query()["name"]
	if len(names) > 100 {
		return fmt.Errorf("%w: too many names", store.ErrInvalid)
	}
	out, err := s.offers.Prices(r.Context(), names)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) listAgents(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	out, err := s.store.Agents(r.Context(), session.User.ID)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) removeAgent(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	if err := s.store.RemoveAgent(r.Context(), session.User.ID, r.PathValue("id")); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// agentRequest tells the user who wants to get into their recipes. The query is
// that of the address where the agent sent them.
func (s *Server) agentRequest(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	req, err := s.auth.ReadAgentRequest(r.URL.Query())
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, struct {
		auth.AgentRequest
		User string `json:"user"`
	}{req, session.User.Name})
	return nil
}

func (s *Server) allowAgent(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	req, err := s.auth.ReadAgentRequest(r.URL.Query())
	if err != nil {
		return err
	}
	to, err := s.auth.AllowAgent(r, req, session.User.ID)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]string{"redirect": to})
	return nil
}

type apiError struct {
	Error string `json:"error"`
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) error {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody)).Decode(v); err != nil {
		return fmt.Errorf("%w: %v", store.ErrInvalid, err)
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		slog.Debug("write response", "err", err)
	}
}

func writeError(w http.ResponseWriter, err error) {
	status := http.StatusInternalServerError
	switch {
	case errors.Is(err, store.ErrNotFound):
		status = http.StatusNotFound
	case errors.Is(err, store.ErrForbidden):
		status = http.StatusForbidden
	case errors.Is(err, store.ErrLastOwner):
		status = http.StatusConflict
	case errors.Is(err, store.ErrInvalid):
		status = http.StatusBadRequest
	case errors.Is(err, context.Canceled):
		return // the client is gone
	default:
		slog.Error("request failed", "err", err)
		err = errors.New("internal error")
	}
	writeJSON(w, status, apiError{err.Error()})
}
