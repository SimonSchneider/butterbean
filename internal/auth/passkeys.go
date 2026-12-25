package auth

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"

	"github.com/simonschneider/butterbean/internal/passkey"
	"github.com/simonschneider/butterbean/internal/store"
)

// MinSetupCode is how long a setup code has to be, as it's all that protects a
// new server.
const MinSetupCode = 16

const maxAnswer = 64 << 10

func (a *Auth) registerPasskeys(mux *http.ServeMux) {
	mux.HandleFunc("POST /auth/passkeys/signin/challenge", answer(a.signInChallenge))
	mux.HandleFunc("POST /auth/passkeys/signin", answer(a.signIn))
	mux.HandleFunc("POST /auth/passkeys/challenge", answer(a.newChallenge))
	mux.HandleFunc("POST /auth/passkeys", answer(a.addPasskey))
	mux.HandleFunc("GET /auth/invites/{token}", answer(a.previewInvite))
	mux.HandleFunc("GET /auth/links/{token}", answer(a.previewLink))

	mux.HandleFunc("GET /auth/passkeys", answer(a.listPasskeys))
	mux.HandleFunc("DELETE /auth/passkeys/{id}", answer(a.removePasskey))
	mux.HandleFunc("POST /auth/links", answer(a.createLink))
}

type options struct {
	Provider bool `json:"provider"` // a login provider
	Passkeys bool `json:"passkeys"`
	Setup    bool `json:"setup"` // the first account can be created now
}

// options tells the web app how to let people in.
func (a *Auth) options(w http.ResponseWriter, r *http.Request) {
	answer(func(w http.ResponseWriter, r *http.Request) (any, error) {
		out := options{Provider: a.cfg.Issuer != "", Passkeys: a.cfg.Passkeys != nil}
		if out.Passkeys && a.cfg.SetupCode != "" {
			var err error
			if out.Setup, err = a.store.NeedsSetup(r.Context()); err != nil {
				return nil, err
			}
		}
		return out, nil
	})(w, r)
}

type challenge struct {
	Challenge string `json:"challenge"` // to sign, as text
	Site      string `json:"site"`
	// For a new passkey: whose it will be, and the ones they have.
	User  *store.User `json:"user,omitempty"`
	Known []string    `json:"known,omitempty"`
}

func (a *Auth) signInChallenge(w http.ResponseWriter, r *http.Request) (any, error) {
	c, _, err := a.store.CreateChallenge(r.Context(), store.Challenge{Purpose: store.SignIn})
	return challenge{Challenge: c, Site: a.cfg.Passkeys.ID}, err
}

func (a *Auth) signIn(w http.ResponseWriter, r *http.Request) (any, error) {
	var used passkey.Used
	if err := readJSON(w, r, &used); err != nil {
		return nil, err
	}
	c := challengeIn(used.ClientData)
	p, err := a.store.TakeSignIn(r.Context(), c, used.ID.String())
	if errors.Is(err, store.ErrNotFound) {
		return nil, refusal("This passkey isn’t known here, or it took too long. If you removed it from your account, delete it from this device too.")
	}
	if err != nil {
		return nil, err
	}
	if err := a.cfg.Passkeys.Use(encoded(c), p.PublicKey, used); err != nil {
		return nil, err
	}
	if len(used.User) > 0 && string(used.User) != p.UserID {
		return nil, passkey.ErrInvalid
	}
	token, user, err := a.store.PasskeySession(r.Context(), p.ID, a.cfg.SessionTTL)
	if err != nil {
		return nil, err
	}
	a.setSession(w, token)
	return user, nil
}

// newChallenge starts creating a passkey. One of the fields says what entitles
// them to it; without any it's for whoever is signed in.
func (a *Auth) newChallenge(w http.ResponseWriter, r *http.Request) (any, error) {
	var req struct {
		Name   string `json:"name"` // of a new user
		Setup  string `json:"setup"`
		Invite string `json:"invite"`
		Link   string `json:"link"`
	}
	if err := readJSON(w, r, &req); err != nil {
		return nil, err
	}
	c := store.Challenge{User: store.User{Name: req.Name}}
	switch {
	case req.Setup != "":
		if a.cfg.SetupCode == "" || subtle.ConstantTimeCompare([]byte(req.Setup), []byte(a.cfg.SetupCode)) != 1 {
			return nil, refusal("That isn’t the setup code.")
		}
		c.Purpose = store.Setup
	case req.Invite != "":
		c.Purpose, c.Token = store.ByInvite, req.Invite
	case req.Link != "":
		c.Purpose, c.Token = store.ByLink, req.Link
	default:
		session, err := a.Session(r)
		if err != nil {
			return nil, signedOut(err)
		}
		c.Purpose, c.User = store.ForMyself, session.User
	}
	text, user, err := a.store.CreateChallenge(r.Context(), c)
	if err != nil {
		return nil, err
	}
	out := challenge{Challenge: text, Site: a.cfg.Passkeys.ID, User: &user}
	known, err := a.store.Passkeys(r.Context(), user.ID)
	for _, p := range known {
		out.Known = append(out.Known, p.ID)
	}
	return out, err
}

type added struct {
	User store.User `json:"user"`
	// What a new user was invited to.
	Scope string `json:"scope,omitempty"`
	Type  string `json:"type,omitempty"`
}

func (a *Auth) addPasskey(w http.ResponseWriter, r *http.Request) (any, error) {
	var req struct {
		passkey.Created
		Name string `json:"name"` // of the device
	}
	if err := readJSON(w, r, &req); err != nil {
		return nil, err
	}
	session, err := a.Session(r)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return nil, err
	}
	c := challengeIn(req.ClientData)
	if err := a.cfg.Passkeys.Create(encoded(c), req.Created); err != nil {
		return nil, err
	}
	res, err := a.store.AddPasskey(r.Context(), c, session.User.ID, store.Passkey{ID: req.ID.String(), PublicKey: req.PublicKey, Name: req.Name}, a.cfg.SessionTTL)
	if errors.Is(err, store.ErrNotFound) {
		return nil, refusal("This took too long, or the link was already used. Try again.")
	}
	if err != nil {
		return nil, err
	}
	if res.Token != "" {
		a.setSession(w, res.Token)
	}
	a.Notify(res.Affected)
	return added{User: res.User, Scope: res.Scope, Type: res.Type}, nil
}

func (a *Auth) previewInvite(w http.ResponseWriter, r *http.Request) (any, error) {
	return a.store.PreviewInvite(r.Context(), r.PathValue("token"))
}

func (a *Auth) previewLink(w http.ResponseWriter, r *http.Request) (any, error) {
	u, err := a.store.PasskeyLink(r.Context(), r.PathValue("token"))
	return map[string]string{"name": u.Name}, err
}

func (a *Auth) listPasskeys(w http.ResponseWriter, r *http.Request) (any, error) {
	session, err := a.Session(r)
	if err != nil {
		return nil, signedOut(err)
	}
	return a.store.Passkeys(r.Context(), session.User.ID)
}

func (a *Auth) removePasskey(w http.ResponseWriter, r *http.Request) (any, error) {
	session, err := a.Session(r)
	if err != nil {
		return nil, signedOut(err)
	}
	return nil, a.store.RemovePasskey(r.Context(), session.User.ID, r.PathValue("id"), a.cfg.Issuer != "")
}

func (a *Auth) createLink(w http.ResponseWriter, r *http.Request) (any, error) {
	session, err := a.Session(r)
	if err != nil {
		return nil, signedOut(err)
	}
	token, err := a.store.CreatePasskeyLink(r.Context(), session.User.ID, store.DeviceLinkTTL)
	return map[string]string{"token": token}, err
}

// A challenge is random text. Browsers take its bytes, and report them as
// base64url.
func encoded(challenge string) string { return passkey.Bytes(challenge).String() }

// challengeIn returns "" if there is none, which is never a challenge of ours.
func challengeIn(clientData passkey.Bytes) string {
	var b passkey.Bytes
	if err := b.UnmarshalJSON([]byte(`"` + passkey.Challenge(clientData) + `"`)); err != nil {
		return ""
	}
	return string(b)
}

// refusal is an error whose text is for the user.
type refusal string

func (r refusal) Error() string { return string(r) }

var errSignedOut = errors.New("not signed in")

func signedOut(err error) error {
	if errors.Is(err, store.ErrNotFound) {
		return errSignedOut
	}
	return err
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) error {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxAnswer)).Decode(v); err != nil {
		return errors.Join(store.ErrInvalid, err)
	}
	return nil
}

// answer writes what a handler returns as JSON.
func answer(h func(http.ResponseWriter, *http.Request) (any, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		out, err := h(w, r)
		status := http.StatusOK
		if errors.Is(err, context.Canceled) {
			return // the client is gone
		}
		if err != nil {
			var told refusal
			switch {
			case errors.As(err, &told):
				status = http.StatusUnprocessableEntity
			case errors.Is(err, store.ErrLastPasskey):
				status, err = http.StatusUnprocessableEntity, errors.New("This is your only way to sign in. Add another passkey first.")
			case errors.Is(err, errSignedOut):
				status = http.StatusUnauthorized
			case errors.Is(err, store.ErrNotFound):
				status = http.StatusNotFound
			case errors.Is(err, store.ErrInvalid):
				status = http.StatusBadRequest
			case errors.Is(err, passkey.ErrInvalid):
				slog.Warn("passkey refused", "err", err)
				status, err = http.StatusUnprocessableEntity, errors.New("That passkey couldn’t be checked. Try again.")
			default:
				slog.Error("request failed", "err", err)
				status, err = http.StatusInternalServerError, errors.New("internal error")
			}
			out = map[string]string{"error": err.Error()}
		} else if out == nil {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		if err := json.NewEncoder(w).Encode(out); err != nil {
			slog.Debug("write response", "err", err)
		}
	}
}
