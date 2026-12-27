package store

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"errors"
	"time"
)

const (
	agentCodeTTL = 5 * time.Minute
	// AgentAccessTTL is how long an agent can go without refreshing its tokens.
	AgentAccessTTL = time.Hour
	// How long an agent stays connected without being used.
	agentTTL = 90 * 24 * time.Hour
	// Two requests at once may both use the same refresh token. After this
	// time, somebody has a copy of it.
	refreshGrace = time.Minute
)

// Agent is a program that a user lets into their recipes.
type Agent struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	CreatedAt int64  `json:"createdAt"`
	UsedAt    int64  `json:"usedAt"`
}

// AgentCode is what a user agreed to, until the agent comes for its tokens.
type AgentCode struct {
	UserID, Client, Name, RedirectURI, Challenge string
}

// AgentTokens let an agent in.
type AgentTokens struct{ Access, Refresh string }

// CreateAgentCode returns a code that gets an agent its first tokens, once.
func (s *Store) CreateAgentCode(ctx context.Context, c AgentCode) (string, error) {
	code, hash := newToken()
	now := s.now()
	return code, s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM agent_codes WHERE expires_at <= ?`, now.UnixMilli()); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO agent_codes (hash, user_id, client_hash, name, redirect_uri, challenge, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
			hash, c.UserID, hashToken(c.Client), c.Name, c.RedirectURI, c.Challenge, now.Add(agentCodeTTL).UnixMilli())
		return err
	})
}

// ConnectAgent trades a code for tokens. It returns ErrNotFound unless
// everything is as it was when the user agreed. A code only gets one try.
func (s *Store) ConnectAgent(ctx context.Context, code, client, redirectURI, verifier string) (AgentTokens, error) {
	var tokens AgentTokens
	ok := false
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var c AgentCode
		var expires int64
		err := tx.QueryRowContext(ctx, `DELETE FROM agent_codes WHERE hash = ? RETURNING user_id, client_hash, name, redirect_uri, challenge, expires_at`, hashToken(code)).
			Scan(&c.UserID, &c.Client, &c.Name, &c.RedirectURI, &c.Challenge, &expires)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		now := s.now()
		sum := sha256.Sum256([]byte(verifier))
		if now.UnixMilli() >= expires || c.Client != hashToken(client) || c.RedirectURI != redirectURI ||
			subtle.ConstantTimeCompare([]byte(base64.RawURLEncoding.EncodeToString(sum[:])), []byte(c.Challenge)) != 1 {
			return nil // and commit, so that the code is gone
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM agents WHERE expires_at <= ?`, now.UnixMilli()); err != nil {
			return err
		}
		var access, refresh string
		tokens.Access, access = newToken()
		tokens.Refresh, refresh = newToken()
		ok = true
		_, err = tx.ExecContext(ctx, `
			INSERT INTO agents (id, user_id, client_hash, name, created_at, used_at, access_hash, access_expires_at, refresh_hash, expires_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			newID(), c.UserID, c.Client, c.Name, now.UnixMilli(), now.UnixMilli(), access, now.Add(AgentAccessTTL).UnixMilli(), refresh, now.Add(agentTTL).UnixMilli())
		return err
	})
	if err != nil {
		return AgentTokens{}, err
	}
	if !ok {
		return AgentTokens{}, ErrNotFound
	}
	return tokens, nil
}

// RefreshAgent trades a refresh token for new tokens. Using one a second time
// disconnects the agent, as then it isn't the only one who has it.
func (s *Store) RefreshAgent(ctx context.Context, refresh, client string) (AgentTokens, error) {
	var tokens AgentTokens
	ok := false
	err := s.tx(ctx, func(tx *sql.Tx) error {
		now := s.now()
		hash := hashToken(refresh)
		var id, current string
		var usedAt int64
		err := tx.QueryRowContext(ctx, `SELECT id, refresh_hash, used_at FROM agents WHERE (refresh_hash = ? OR previous_hash = ?) AND client_hash = ? AND expires_at > ?`,
			hash, hash, hashToken(client), now.UnixMilli()).Scan(&id, &current, &usedAt)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		if current != hash {
			if now.Sub(time.UnixMilli(usedAt)) > refreshGrace {
				_, err = tx.ExecContext(ctx, `DELETE FROM agents WHERE id = ?`, id)
			}
			return err
		}
		var access, next string
		tokens.Access, access = newToken()
		tokens.Refresh, next = newToken()
		ok = true
		_, err = tx.ExecContext(ctx, `
			UPDATE agents SET previous_hash = refresh_hash, refresh_hash = ?, access_hash = ?, access_expires_at = ?, used_at = ?, expires_at = ? WHERE id = ?`,
			next, access, now.Add(AgentAccessTTL).UnixMilli(), now.UnixMilli(), now.Add(agentTTL).UnixMilli(), id)
		return err
	})
	if err != nil {
		return AgentTokens{}, err
	}
	if !ok {
		return AgentTokens{}, ErrNotFound
	}
	return tokens, nil
}

// AgentUser returns whose agent has this access token, or ErrNotFound.
func (s *Store) AgentUser(ctx context.Context, access string) (userID string, err error) {
	err = s.db.QueryRowContext(ctx, `SELECT user_id FROM agents WHERE access_hash = ? AND access_expires_at > ?`,
		hashToken(access), s.now().UnixMilli()).Scan(&userID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	return userID, err
}

// Agents lists the user's agents, the latest first.
func (s *Store) Agents(ctx context.Context, userID string) (out []Agent, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) (err error) {
		out, err = collect(ctx, tx, func(r *sql.Rows, a *Agent) error {
			return r.Scan(&a.ID, &a.Name, &a.CreatedAt, &a.UsedAt)
		}, `SELECT id, name, created_at, used_at FROM agents WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC, id`, userID, s.now().UnixMilli())
		return err
	})
	return out, err
}

// RemoveAgent ends an agent's access at once.
func (s *Store) RemoveAgent(ctx context.Context, userID, id string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM agents WHERE id = ? AND user_id = ?`, id, userID)
	return err
}
