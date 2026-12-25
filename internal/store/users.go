package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// User is a person who has signed in at least once.
type User struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Email string `json:"email"`
}

// UpsertUser records a sign-in. A person is identified by the provider's
// issuer and subject, never by email, which can change hands.
func (s *Store) UpsertUser(ctx context.Context, issuer, subject, name, email string) (User, error) {
	u := User{Name: name, Email: email}
	err := s.db.QueryRowContext(ctx, `
		INSERT INTO users (id, issuer, subject, name, email, created_at) VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT (issuer, subject) DO UPDATE SET name = excluded.name, email = excluded.email
		RETURNING id`,
		newID(), issuer, subject, name, email, s.now().UnixMilli()).Scan(&u.ID)
	return u, err
}

// CreateSession returns a new session token for the user.
func (s *Store) CreateSession(ctx context.Context, userID string, ttl time.Duration) (token string, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) (err error) {
		token, err = s.createSession(ctx, tx, userID, "", ttl)
		return err
	})
	return token, err
}

// createSession also notes which passkey was used, if any.
func (s *Store) createSession(ctx context.Context, tx *sql.Tx, userID, passkeyID string, ttl time.Duration) (string, error) {
	token, hash := newToken()
	now := s.now()
	if _, err := tx.ExecContext(ctx, `DELETE FROM sessions WHERE expires_at <= ?`, now.UnixMilli()); err != nil {
		return "", err
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO sessions (token_hash, user_id, created_at, expires_at, passkey_id) VALUES (?, ?, ?, ?, nullif(?, ''))`,
		hash, userID, now.UnixMilli(), now.Add(ttl).UnixMilli(), passkeyID)
	return token, err
}

// Session resolves a session token to its user and expiry time.
func (s *Store) Session(ctx context.Context, token string) (User, time.Time, error) {
	var u User
	var expires int64
	err := s.db.QueryRowContext(ctx, `
		SELECT u.id, u.name, u.email, s.expires_at
		FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = ? AND s.expires_at > ?`,
		hashToken(token), s.now().UnixMilli()).Scan(&u.ID, &u.Name, &u.Email, &expires)
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, time.Time{}, ErrNotFound
	}
	return u, time.UnixMilli(expires), err
}

// DeleteSession signs a device out.
func (s *Store) DeleteSession(ctx context.Context, token string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM sessions WHERE token_hash = ?`, hashToken(token))
	return err
}
