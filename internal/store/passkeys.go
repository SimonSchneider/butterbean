package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
	"unicode/utf8"
)

// passkeyIssuer stands in for the login provider of users who only have
// passkeys. Real issuers are addresses.
const passkeyIssuer = "passkey"

const (
	challengeTTL = 5 * time.Minute
	// DeviceLinkTTL is for people who have both devices at hand.
	DeviceLinkTTL = 10 * time.Minute
	// RecoveryLinkTTL is for links that have to be sent to someone.
	RecoveryLinkTTL = 24 * time.Hour
)

// ErrLastPasskey protects people from locking themselves out.
var ErrLastPasskey = errors.New("this is the only way to sign in to the account")

// Purpose is what a challenge is for, and so what entitles someone to it.
type Purpose string

const (
	SignIn    Purpose = "signin"
	Setup     Purpose = "setup"  // the first account
	ByInvite  Purpose = "invite" // a new account, for someone who was invited
	ByLink    Purpose = "link"   // another passkey, on a device that isn't signed in
	ForMyself Purpose = "add"    // another passkey, on a device that is
)

// Challenge is something for a device to sign, once.
type Challenge struct {
	Purpose Purpose
	Token   string // of the invitation or link
	User    User   // who gets the passkey
}

// Passkey is a way for a user to sign in.
type Passkey struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	CreatedAt int64  `json:"createdAt"`
	UsedAt    int64  `json:"usedAt"`
	PublicKey []byte `json:"-"`
	UserID    string `json:"-"`
}

// NeedsSetup reports whether there are no users yet.
func (s *Store) NeedsSetup(ctx context.Context) (bool, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT count(*) FROM (SELECT 1 FROM users LIMIT 1)`).Scan(&n)
	return n == 0, err
}

// CreateChallenge returns a new challenge, and for a new passkey also whose it
// will be. It returns ErrNotFound if nothing entitles them to it. For a new
// user, c.User has only a name, and for ForMyself it's the one signed in.
func (s *Store) CreateChallenge(ctx context.Context, c Challenge) (challenge string, user User, err error) {
	challenge, hash := newToken()
	now := s.now()
	err = s.tx(ctx, func(tx *sql.Tx) error {
		user = c.User
		switch c.Purpose {
		case Setup, ByInvite:
			user = User{ID: newID(), Name: strings.TrimSpace(c.User.Name)}
			if n := utf8.RuneCountInString(user.Name); n == 0 || n > 100 {
				return ErrInvalid
			}
			if c.Purpose == ByInvite {
				if _, err := s.invite(ctx, tx, hashToken(c.Token)); err != nil {
					return err
				}
			} else if err := requireSetup(ctx, tx); err != nil {
				return err
			}
		case ByLink:
			if user, err = s.passkeyLink(ctx, tx, hashToken(c.Token)); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM passkey_challenges WHERE expires_at <= ?`, now.UnixMilli()); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO passkey_challenges (hash, purpose, token_hash, user_id, name, expires_at) VALUES (?, ?, ?, ?, ?, ?)`,
			hash, c.Purpose, hashToken(c.Token), user.ID, user.Name, now.Add(challengeTTL).UnixMilli())
		return err
	})
	return challenge, user, err
}

// takeChallenge uses a challenge up. It has to be for one of the purposes.
func (s *Store) takeChallenge(ctx context.Context, tx *sql.Tx, challenge string, purposes ...Purpose) (purpose Purpose, tokenHash string, user User, err error) {
	var expires int64
	err = tx.QueryRowContext(ctx, `DELETE FROM passkey_challenges WHERE hash = ? RETURNING purpose, token_hash, user_id, name, expires_at`, hashToken(challenge)).
		Scan(&purpose, &tokenHash, &user.ID, &user.Name, &expires)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", User{}, ErrNotFound
	}
	if err != nil {
		return "", "", User{}, err
	}
	for _, p := range purposes {
		if p == purpose && expires > s.now().UnixMilli() {
			return purpose, tokenHash, user, nil
		}
	}
	return "", "", User{}, ErrNotFound
}

// TakeSignIn uses up the challenge of someone signing in, and returns the
// passkey they say they have.
func (s *Store) TakeSignIn(ctx context.Context, challenge, passkeyID string) (Passkey, error) {
	err := s.tx(ctx, func(tx *sql.Tx) error {
		_, _, _, err := s.takeChallenge(ctx, tx, challenge, SignIn)
		return err
	})
	if err != nil {
		return Passkey{}, err
	}
	p := Passkey{ID: passkeyID}
	err = s.db.QueryRowContext(ctx, `SELECT user_id, public_key FROM passkeys WHERE id = ?`, passkeyID).Scan(&p.UserID, &p.PublicKey)
	if errors.Is(err, sql.ErrNoRows) {
		return p, ErrNotFound
	}
	return p, err
}

// PasskeySession signs a device in, after its passkey was checked.
func (s *Store) PasskeySession(ctx context.Context, passkeyID string, ttl time.Duration) (token string, user User, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) error {
		err := tx.QueryRowContext(ctx, `
			UPDATE passkeys SET used_at = ? WHERE id = ?
			RETURNING user_id, (SELECT name FROM users WHERE id = user_id), (SELECT email FROM users WHERE id = user_id)`, s.now().UnixMilli(), passkeyID).
			Scan(&user.ID, &user.Name, &user.Email)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound // removed just now
		}
		if err != nil {
			return err
		}
		token, err = s.createSession(ctx, tx, user.ID, passkeyID, ttl)
		return err
	})
	return token, user, err
}

// Added is what came of a new passkey.
type Added struct {
	User  User
	Token string // of a new session, unless the device was signed in
	Scope string // what a new user was invited to
	Type  string // of that scope
	// Affected are the users who should hear about it.
	Affected []string
}

// AddPasskey stores a passkey that was checked, and uses its challenge up. That
// also creates the user, if the challenge is for a new one. signedIn is the
// user that the device is signed in as, if any.
func (s *Store) AddPasskey(ctx context.Context, challenge, signedIn string, p Passkey, ttl time.Duration) (Added, error) {
	var out Added
	err := s.tx(ctx, func(tx *sql.Tx) error {
		purpose, tokenHash, user, err := s.takeChallenge(ctx, tx, challenge, Setup, ByInvite, ByLink, ForMyself)
		if err != nil {
			return err
		}
		now := s.now().UnixMilli()
		switch purpose {
		case ForMyself:
			if user.ID != signedIn {
				return ErrNotFound
			}
		case ByLink:
			if user, err = s.passkeyLink(ctx, tx, tokenHash); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM passkey_links WHERE token_hash = ?`, tokenHash); err != nil {
				return err
			}
		case Setup, ByInvite:
			if purpose == Setup {
				if err := requireSetup(ctx, tx); err != nil {
					return err
				}
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO users (id, issuer, subject, name, email, created_at) VALUES (?, ?, ?, ?, '', ?)`,
				user.ID, passkeyIssuer, user.ID, user.Name, now); err != nil {
				return err
			}
			if purpose == ByInvite {
				invite, affected, err := s.acceptInvite(ctx, tx, user.ID, tokenHash)
				if err != nil {
					return err
				}
				out.Scope, out.Type, out.Affected = invite.Scope, invite.Type, affected
			}
		}
		out.User = user
		name := []rune(strings.TrimSpace(p.Name))
		if len(name) == 0 {
			name = []rune("Passkey")
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO passkeys (id, user_id, public_key, name, created_at, used_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
			p.ID, user.ID, p.PublicKey, string(name[:min(len(name), 50)]), now, now)
		if err := expectRow(res, err); errors.Is(err, ErrNotFound) {
			return ErrInvalid // it exists
		} else if err != nil {
			return err
		}
		if purpose != ForMyself {
			out.Token, err = s.createSession(ctx, tx, user.ID, p.ID, ttl)
		}
		return err
	})
	if err != nil {
		return Added{}, err
	}
	return out, nil
}

func requireSetup(ctx context.Context, tx *sql.Tx) error {
	var n int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM (SELECT 1 FROM users LIMIT 1)`).Scan(&n); err != nil {
		return err
	}
	if n > 0 {
		return ErrNotFound
	}
	return nil
}

// Passkeys lists a user's passkeys.
func (s *Store) Passkeys(ctx context.Context, userID string) ([]Passkey, error) {
	var out []Passkey
	err := s.tx(ctx, func(tx *sql.Tx) (err error) {
		out, err = collect(ctx, tx, func(r *sql.Rows, p *Passkey) error { return r.Scan(&p.ID, &p.Name, &p.CreatedAt, &p.UsedAt) },
			`SELECT id, name, created_at, used_at FROM passkeys WHERE user_id = ? ORDER BY created_at, id`, userID)
		return err
	})
	return out, err
}

// RemovePasskey removes one of a user's passkeys, and signs out the devices
// that used it. Whatever such a device may have started, to get in again
// another way, stops working too. canLogin says whether people can sign in through a login
// provider too.
func (s *Store) RemovePasskey(ctx context.Context, userID, id string, canLogin bool) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := expectRow(tx.ExecContext(ctx, `DELETE FROM passkeys WHERE id = ? AND user_id = ?`, id, userID)); err != nil {
			return err
		}
		for _, q := range []string{`DELETE FROM passkey_links WHERE user_id = ?`, `DELETE FROM passkey_challenges WHERE user_id = ?`} {
			if _, err := tx.ExecContext(ctx, q, userID); err != nil {
				return err
			}
		}
		var issuer string
		var left int
		if err := tx.QueryRowContext(ctx, `SELECT issuer, (SELECT count(*) FROM passkeys WHERE user_id = users.id) FROM users WHERE id = ?`, userID).
			Scan(&issuer, &left); err != nil {
			return err
		}
		if left == 0 && (issuer == passkeyIssuer || !canLogin) {
			return ErrLastPasskey
		}
		return nil
	})
}

// CreatePasskeyLink returns the token of a link that adds a passkey to the
// user's account, once.
func (s *Store) CreatePasskeyLink(ctx context.Context, userID string, ttl time.Duration) (string, error) {
	token, hash := newToken()
	now := s.now()
	return token, s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM passkey_links WHERE expires_at <= ?`, now.UnixMilli()); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO passkey_links (token_hash, user_id, expires_at) VALUES (?, ?, ?)`, hash, userID, now.Add(ttl).UnixMilli())
		return err
	})
}

// PasskeyLink says whose account a link is for.
func (s *Store) PasskeyLink(ctx context.Context, token string) (User, error) {
	var u User
	err := s.tx(ctx, func(tx *sql.Tx) (err error) {
		u, err = s.passkeyLink(ctx, tx, hashToken(token))
		return err
	})
	return u, err
}

func (s *Store) passkeyLink(ctx context.Context, tx *sql.Tx, tokenHash string) (User, error) {
	var u User
	err := tx.QueryRowContext(ctx, `
		SELECT u.id, u.name, u.email FROM passkey_links l JOIN users u ON u.id = l.user_id
		WHERE l.token_hash = ? AND l.expires_at > ?`, tokenHash, s.now().UnixMilli()).Scan(&u.ID, &u.Name, &u.Email)
	if errors.Is(err, sql.ErrNoRows) {
		return u, ErrNotFound
	}
	return u, err
}

// FindUsers returns the users with this name, email address or id.
func (s *Store) FindUsers(ctx context.Context, who string) ([]User, error) {
	var out []User
	err := s.tx(ctx, func(tx *sql.Tx) (err error) {
		out, err = collect(ctx, tx, func(r *sql.Rows, u *User) error { return r.Scan(&u.ID, &u.Name, &u.Email) },
			`SELECT id, name, email FROM users WHERE id = ?1 OR name = ?1 COLLATE NOCASE OR email = ?1 COLLATE NOCASE ORDER BY created_at, id`, who)
		return err
	})
	return out, err
}
