package server

import (
	"errors"
	"net/http"
	"strings"

	"github.com/simonschneider/butterbean/internal/auth"
	"github.com/simonschneider/butterbean/internal/store"
)

// Automatic backups. A program with a token gets the user's export as JSON, and
// then each photo that it doesn't have yet. Photos never change, and asking for
// them one by one keeps every answer small. docs/architecture.md says how to
// make an export file of them.

func (s *Server) registerBackups(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/backup", s.withBackupToken(s.backup))
	mux.HandleFunc("GET /api/backup/photos/{id}", s.withBackupToken(s.backupPhoto))
	mux.HandleFunc("GET /api/backup/tokens", s.signedIn(s.listBackupTokens))
	mux.HandleFunc("POST /api/backup/tokens", s.signedIn(s.createBackupToken))
	mux.HandleFunc("DELETE /api/backup/tokens/{id}", s.signedIn(s.removeBackupToken))
}

func (s *Server) withBackupToken(h func(w http.ResponseWriter, r *http.Request, token string) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		scheme, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
		token = strings.TrimSpace(token)
		err := store.ErrNotFound
		if strings.EqualFold(scheme, "Bearer") {
			_, err = s.store.BackupUser(r.Context(), token)
		}
		if errors.Is(err, store.ErrNotFound) {
			w.Header().Set("WWW-Authenticate", "Bearer")
			writeJSON(w, http.StatusUnauthorized, apiError{"unknown backup token"})
			return
		}
		if err == nil {
			err = h(w, r, token)
		}
		if err != nil {
			writeError(w, err)
		}
	}
}

func (s *Server) backup(w http.ResponseWriter, r *http.Request, token string) error {
	out, err := s.store.Export(r.Context(), token)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) backupPhoto(w http.ResponseWriter, r *http.Request, _ string) error {
	return s.photo(w, r, auth.Session{})
}

func (s *Server) listBackupTokens(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	out, err := s.store.BackupTokens(r.Context(), session.User.ID)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) createBackupToken(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	token, err := s.store.CreateBackupToken(r.Context(), session.User.ID)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusCreated, map[string]string{"token": token})
	return nil
}

func (s *Server) removeBackupToken(w http.ResponseWriter, r *http.Request, session auth.Session) error {
	if err := s.store.RemoveBackupToken(r.Context(), session.User.ID, r.PathValue("id")); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}
