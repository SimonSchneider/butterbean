package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"

	"github.com/simonschneider/butterbean/internal/schema"
)

// BackupToken lets a program download what a user can see, and nothing else.
type BackupToken struct {
	ID        string `json:"id"`
	CreatedAt int64  `json:"createdAt"`
	UsedAt    *int64 `json:"usedAt"` // nil if it never was
}

// CreateBackupToken returns a new token, which can't be read again later.
func (s *Store) CreateBackupToken(ctx context.Context, userID string) (string, error) {
	token, hash := newToken()
	_, err := s.db.ExecContext(ctx, `INSERT INTO backup_tokens (id, user_id, hash, created_at) VALUES (?, ?, ?, ?)`, newID(), userID, hash, s.now().UnixMilli())
	return token, err
}

// BackupTokens lists the user's tokens, the latest first.
func (s *Store) BackupTokens(ctx context.Context, userID string) (out []BackupToken, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) (err error) {
		out, err = collect(ctx, tx, func(r *sql.Rows, t *BackupToken) error {
			return r.Scan(&t.ID, &t.CreatedAt, &t.UsedAt)
		}, `SELECT id, created_at, used_at FROM backup_tokens WHERE user_id = ? ORDER BY created_at DESC, id`, userID)
		return err
	})
	return out, err
}

// RemoveBackupToken stops a token from working.
func (s *Store) RemoveBackupToken(ctx context.Context, userID, id string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM backup_tokens WHERE id = ? AND user_id = ?`, id, userID)
	return err
}

// BackupUser returns whose token this is, or ErrNotFound.
func (s *Store) BackupUser(ctx context.Context, token string) (userID string, err error) {
	err = s.db.QueryRowContext(ctx, `SELECT user_id FROM backup_tokens WHERE hash = ?`, hashToken(token)).Scan(&userID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	return userID, err
}

// Export is what the web app's export file says before the photos. The type
// Contents in web/src/transfer.ts is the same.
type Export struct {
	User     string        `json:"user"`
	Entities []SavedEntity `json:"entities"`
	// Households says by scope which of the user's households uses it.
	Households map[string]string `json:"households"`
	Photos     []SavedPhoto      `json:"photos"`
}

// SavedEntity is an entity without the fields that have their default value.
type SavedEntity struct {
	ID     string                     `json:"id"`
	Type   string                     `json:"type"`
	Scope  string                     `json:"scope"`
	Fields map[string]json.RawMessage `json:"fields"`
}

// SavedPhoto says what there is to download.
type SavedPhoto struct {
	ID   string `json:"id"`
	Type string `json:"type"`
	Size int64  `json:"size"`
}

// Export returns everything that the token's user can see, as exportFile in
// web/src/transfer.ts does, and notes that the token was used.
func (s *Store) Export(ctx context.Context, token string) (Export, error) {
	out := Export{Entities: []SavedEntity{}, Households: map[string]string{}, Photos: []SavedPhoto{}}
	err := s.tx(ctx, func(tx *sql.Tx) error {
		err := tx.QueryRowContext(ctx, `UPDATE backup_tokens SET used_at = ? WHERE hash = ? RETURNING user_id`, s.now().UnixMilli(), hashToken(token)).Scan(&out.User)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		type scope struct {
			id, typ   string
			household sql.NullString
		}
		scopes, err := collect(ctx, tx, func(r *sql.Rows, sc *scope) error { return r.Scan(&sc.id, &sc.typ, &sc.household) }, `
			WITH mine AS (SELECT DISTINCT scope_id FROM access WHERE user_id = ?)
			SELECT s.id, s.type,
			       (SELECT min(g.household_id) FROM grants g WHERE g.scope_id = s.id AND g.household_id IN (SELECT scope_id FROM mine))
			FROM mine JOIN scopes s ON s.id = mine.scope_id
			ORDER BY s.created_at, s.id`, out.User)
		if err != nil {
			return err
		}
		wanted := map[string]bool{}
		for _, sc := range scopes { // one at a time, as memory is limited on Cloudflare
			found, err := collect(ctx, tx, func(r *sql.Rows, e *SavedEntity) error {
				var fields []byte
				if err := r.Scan(&e.ID, &e.Type, &e.Scope, &fields); err != nil {
					return err
				}
				return json.Unmarshal(fields, &e.Fields)
			}, `SELECT id, type, scope_id, fields FROM entities WHERE scope_id = ? AND NOT deleted ORDER BY seq`, sc.id)
			if err != nil {
				return err
			}
			kept := found[:0]
			for _, e := range found {
				typ, ok := schema.Lookup(e.Type)
				// An overwritten edit is about what's decided soon, and what others
				// answered in swipe mode only matters to them.
				if !ok || e.Type == "overwritten" || e.Type == "swipe" && fieldText(e.Fields["user"]) != out.User {
					continue
				}
				e.Fields = withoutDefaults(typ, e.Fields)
				kept = append(kept, e)
				if photo := fieldText(e.Fields["photo"]); e.Type == "recipe" && photo != "" {
					wanted[photo] = true
				}
			}
			if sc.typ == "tastes" && len(kept) < 2 {
				continue // there's nothing in it
			}
			out.Entities = append(out.Entities, kept...)
			if sc.household.Valid {
				out.Households[sc.id] = sc.household.String
			}
		}
		photos, err := collect(ctx, tx, func(r *sql.Rows, p *SavedPhoto) error { return r.Scan(&p.ID, &p.Type, &p.Size) },
			`SELECT id, type, length(data) FROM photos ORDER BY id`)
		if err != nil {
			return err
		}
		for _, p := range photos {
			if wanted[p.ID] {
				out.Photos = append(out.Photos, p)
			}
		}
		return nil
	})
	if err != nil {
		return Export{}, err
	}
	return out, nil
}

func fieldText(raw json.RawMessage) string {
	var s string
	_ = json.Unmarshal(raw, &s) // anything else counts as missing
	return s
}

// withoutDefaults leaves only fields of the type that say something.
func withoutDefaults(typ schema.Type, fields map[string]json.RawMessage) map[string]json.RawMessage {
	out := map[string]json.RawMessage{}
	for _, f := range typ.Fields {
		switch v := fields[f.Name]; string(v) {
		case "", "null":
		case `""`:
			if f.Kind != schema.String {
				out[f.Name] = v
			}
		case "false":
			if f.Kind != schema.Bool {
				out[f.Name] = v
			}
		default:
			out[f.Name] = v
		}
	}
	return out
}
