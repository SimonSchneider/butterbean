package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/simonschneider/butterbean/internal/schema"
)

// Role is what a user may do in a scope. Higher roles include lower ones.
type Role int

const (
	NoRole Role = iota
	Viewer      // read
	Editor      // read and write
	Owner       // read, write, share and delete
)

var roleNames = map[Role]string{Viewer: "viewer", Editor: "editor", Owner: "owner"}

func (r Role) MarshalJSON() ([]byte, error) { return json.Marshal(roleNames[r]) }

func (r *Role) UnmarshalJSON(b []byte) error {
	var s string
	if err := json.Unmarshal(b, &s); err != nil {
		return err
	}
	for role, name := range roleNames {
		if name == s {
			*r = role
			return nil
		}
	}
	return fmt.Errorf("unknown role %q", s)
}

const inviteTTL = 7 * 24 * time.Hour

// Sharing describes who has access to a scope.
type Sharing struct {
	Members    []Member         `json:"members"`
	Households []HouseholdGrant `json:"households"`
	Invites    []Invite         `json:"invites"` // only filled in for owners
}

// Member is a user with direct access.
type Member struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Role Role   `json:"role"`
}

// HouseholdGrant gives everyone in a household access.
type HouseholdGrant struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Role Role   `json:"role"`
}

// Invite is an unused invitation link.
type Invite struct {
	ID        string `json:"id"`
	Role      Role   `json:"role"`
	ExpiresAt int64  `json:"expiresAt"`
}

// InvitePreview is what someone holding an invitation link may see.
type InvitePreview struct {
	Scope     string `json:"scope"`
	Type      string `json:"type"`
	Name      string `json:"name"`
	Role      Role   `json:"role"`
	InvitedBy string `json:"invitedBy"`
}

// Sharing lists who has access to a scope the user can see.
func (s *Store) Sharing(ctx context.Context, userID, scopeID string) (Sharing, error) {
	var out Sharing
	err := s.tx(ctx, func(tx *sql.Tx) error {
		role, err := roleIn(ctx, tx, userID, scopeID)
		if err != nil {
			return err
		}
		if role == NoRole {
			return ErrNotFound
		}
		out.Members, err = collect(ctx, tx, func(r *sql.Rows, m *Member) error { return r.Scan(&m.ID, &m.Name, &m.Role) }, `
			SELECT u.id, u.name, g.role FROM grants g JOIN users u ON u.id = g.user_id
			WHERE g.scope_id = ? ORDER BY g.role DESC, u.name, u.id`, scopeID)
		if err != nil {
			return err
		}
		out.Households, err = collect(ctx, tx, func(r *sql.Rows, h *HouseholdGrant) error { return r.Scan(&h.ID, &h.Name, &h.Role) }, `
			SELECT h.id, coalesce(e.fields ->> 'name', ''), g.role
			FROM grants g
			JOIN scopes h ON h.id = g.household_id AND h.deleted_at IS NULL
			JOIN entities e ON e.id = h.id
			WHERE g.scope_id = ? ORDER BY 2, 1`, scopeID)
		if err != nil || role < Owner {
			out.Invites = []Invite{}
			return err
		}
		out.Invites, err = collect(ctx, tx, func(r *sql.Rows, i *Invite) error { return r.Scan(&i.ID, &i.Role, &i.ExpiresAt) }, `
			SELECT id, role, expires_at FROM invites WHERE scope_id = ? AND expires_at > ? ORDER BY expires_at, id`,
			scopeID, s.now().UnixMilli())
		return err
	})
	return out, err
}

// CreateInvite returns the token of a single-use invitation.
func (s *Store) CreateInvite(ctx context.Context, userID, scopeID string, role Role) (string, error) {
	if role == NoRole {
		return "", ErrInvalid
	}
	token, hash := newToken()
	return token, s.tx(ctx, func(tx *sql.Tx) error {
		if err := requireOwner(ctx, tx, userID, scopeID); err != nil {
			return err
		}
		now := s.now()
		if _, err := tx.ExecContext(ctx, `DELETE FROM invites WHERE expires_at <= ?`, now.UnixMilli()); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO invites (id, token_hash, scope_id, role, created_by, expires_at) VALUES (?, ?, ?, ?, ?, ?)`,
			newID(), hash, scopeID, role, userID, now.Add(inviteTTL).UnixMilli())
		return err
	})
}

// DeleteInvite withdraws an unused invitation.
func (s *Store) DeleteInvite(ctx context.Context, userID, scopeID, inviteID string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := requireOwner(ctx, tx, userID, scopeID); err != nil {
			return err
		}
		return expectRow(tx.ExecContext(ctx, `DELETE FROM invites WHERE id = ? AND scope_id = ?`, inviteID, scopeID))
	})
}

// PreviewInvite describes a usable invitation.
func (s *Store) PreviewInvite(ctx context.Context, token string) (InvitePreview, error) {
	var p InvitePreview
	err := s.tx(ctx, func(tx *sql.Tx) (err error) {
		p, err = s.invite(ctx, tx, hashToken(token))
		return err
	})
	return p, err
}

// AcceptInvite gives the user the invitation's role and uses the invitation
// up. It returns the scope and everyone who should hear about the change.
func (s *Store) AcceptInvite(ctx context.Context, userID, token string) (InvitePreview, []string, error) {
	var p InvitePreview
	var affected []string
	err := s.tx(ctx, func(tx *sql.Tx) (err error) {
		p, affected, err = s.acceptInvite(ctx, tx, userID, hashToken(token))
		return err
	})
	return p, affected, err
}

func (s *Store) acceptInvite(ctx context.Context, tx *sql.Tx, userID, tokenHash string) (InvitePreview, []string, error) {
	p, err := s.invite(ctx, tx, tokenHash)
	if err != nil {
		return p, nil, err
	}
	// Access by way of a household doesn't count: a direct invitation
	// should outlast leaving the household.
	var direct Role
	if err := tx.QueryRowContext(ctx, `SELECT coalesce(max(role), 0) FROM grants WHERE scope_id = ? AND user_id = ?`, p.Scope, userID).
		Scan(&direct); err != nil || direct >= p.Role {
		return p, nil, err // nothing to gain, so leave the invitation for someone else
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM invites WHERE token_hash = ?`, tokenHash); err != nil {
		return p, nil, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO grants (scope_id, user_id, role) VALUES (?, ?, ?)
		ON CONFLICT (scope_id, user_id) DO UPDATE SET role = excluded.role`, p.Scope, userID, p.Role); err != nil {
		return p, nil, err
	}
	affected, err := usersWithAccess(ctx, tx, p.Scope)
	return p, affected, err
}

// invite finds a usable invitation. It stops working if whoever made it is no
// longer an owner.
func (s *Store) invite(ctx context.Context, tx *sql.Tx, tokenHash string) (InvitePreview, error) {
	var p InvitePreview
	err := tx.QueryRowContext(ctx, `
		SELECT s.id, s.type, coalesce(e.fields ->> 'name', ''), i.role, u.name
		FROM invites i
		JOIN scopes s ON s.id = i.scope_id
		JOIN entities e ON e.id = s.id
		JOIN users u ON u.id = i.created_by
		WHERE i.token_hash = ? AND i.expires_at > ?
		  AND EXISTS (SELECT 1 FROM access a WHERE a.scope_id = i.scope_id AND a.user_id = i.created_by AND a.role = ?)`,
		tokenHash, s.now().UnixMilli(), Owner).Scan(&p.Scope, &p.Type, &p.Name, &p.Role, &p.InvitedBy)
	if errors.Is(err, sql.ErrNoRows) {
		return p, ErrNotFound
	}
	return p, err
}

// SetMemberRole changes the role of someone with direct access.
func (s *Store) SetMemberRole(ctx context.Context, userID, scopeID, memberID string, role Role) ([]string, error) {
	if role == NoRole {
		return nil, ErrInvalid
	}
	return s.changeAccess(ctx, scopeID, func(tx *sql.Tx) error {
		if err := requireOwner(ctx, tx, userID, scopeID); err != nil {
			return err
		}
		return expectRow(tx.ExecContext(ctx, `UPDATE grants SET role = ? WHERE scope_id = ? AND user_id = ?`, role, scopeID, memberID))
	})
}

// RemoveMember takes away someone's direct access. Anyone may remove
// themselves; removing others takes an owner.
func (s *Store) RemoveMember(ctx context.Context, userID, scopeID, memberID string) ([]string, error) {
	return s.changeAccess(ctx, scopeID, func(tx *sql.Tx) error {
		if userID != memberID {
			if err := requireOwner(ctx, tx, userID, scopeID); err != nil {
				return err
			}
		}
		return expectRow(tx.ExecContext(ctx, `DELETE FROM grants WHERE scope_id = ? AND user_id = ?`, scopeID, memberID))
	})
}

// ShareWithHousehold gives everyone in one of the user's households access.
func (s *Store) ShareWithHousehold(ctx context.Context, userID, scopeID, householdID string, role Role) ([]string, error) {
	if role != Viewer && role != Editor {
		return nil, ErrInvalid
	}
	return s.changeAccess(ctx, scopeID, func(tx *sql.Tx) error {
		if err := requireOwner(ctx, tx, userID, scopeID); err != nil {
			return err
		}
		return grantHousehold(ctx, tx, userID, scopeID, householdID, role)
	})
}

// UnshareWithHousehold takes a household's access away again.
func (s *Store) UnshareWithHousehold(ctx context.Context, userID, scopeID, householdID string) ([]string, error) {
	return s.changeAccess(ctx, scopeID, func(tx *sql.Tx) error {
		if err := requireOwner(ctx, tx, userID, scopeID); err != nil {
			return err
		}
		return expectRow(tx.ExecContext(ctx, `DELETE FROM grants WHERE scope_id = ? AND household_id = ?`, scopeID, householdID))
	})
}

func grantHousehold(ctx context.Context, tx *sql.Tx, userID, scopeID, householdID string, role Role) error {
	var scopeType, householdType string
	err := tx.QueryRowContext(ctx, `SELECT s.type, h.type FROM scopes s, scopes h WHERE s.id = ? AND h.id = ?`, scopeID, householdID).
		Scan(&scopeType, &householdType)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	// Households don't nest: that keeps access one step deep.
	if scopeType == schema.HouseholdType || householdType != schema.HouseholdType {
		return ErrInvalid
	}
	if r, err := roleIn(ctx, tx, userID, householdID); err != nil {
		return err
	} else if r == NoRole {
		return ErrNotFound
	}
	_, err = tx.ExecContext(ctx, `
		INSERT INTO grants (scope_id, household_id, role) VALUES (?, ?, ?)
		ON CONFLICT (scope_id, household_id) DO UPDATE SET role = excluded.role`, scopeID, householdID, role)
	return err
}

// changeAccess runs f and returns everyone who had access before or has it
// after. It fails if f leaves the scope without an owner.
func (s *Store) changeAccess(ctx context.Context, scopeID string, f func(*sql.Tx) error) ([]string, error) {
	var affected []string
	err := s.tx(ctx, func(tx *sql.Tx) error {
		before, err := usersWithAccess(ctx, tx, scopeID)
		if err != nil {
			return err
		}
		if err := f(tx); err != nil {
			return err
		}
		var owners int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM grants WHERE scope_id = ? AND user_id IS NOT NULL AND role = ?`, scopeID, Owner).Scan(&owners); err != nil {
			return err
		}
		if owners == 0 {
			return ErrLastOwner
		}
		after, err := usersWithAccess(ctx, tx, scopeID)
		affected = append(before, after...)
		return err
	})
	if err != nil {
		return nil, err
	}
	return affected, nil
}

// usersWithAccess lists everyone who should sync when the scope or its
// sharing changes. For a household that is its members, who also gain or lose
// everything shared with it.
func usersWithAccess(ctx context.Context, tx *sql.Tx, scopeID string) ([]string, error) {
	return collect(ctx, tx, scanString, `SELECT DISTINCT user_id FROM access WHERE scope_id = ?`, scopeID)
}

func roleIn(ctx context.Context, tx *sql.Tx, userID, scopeID string) (Role, error) {
	var role Role
	err := tx.QueryRowContext(ctx, `SELECT coalesce(max(role), 0) FROM access WHERE scope_id = ? AND user_id = ?`, scopeID, userID).Scan(&role)
	return role, err
}

func requireOwner(ctx context.Context, tx *sql.Tx, userID, scopeID string) error {
	role, err := roleIn(ctx, tx, userID, scopeID)
	switch {
	case err != nil:
		return err
	case role == NoRole:
		return ErrNotFound
	case role < Owner:
		return ErrForbidden
	}
	return nil
}

func expectRow(res sql.Result, err error) error {
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return ErrNotFound
	}
	return nil
}
