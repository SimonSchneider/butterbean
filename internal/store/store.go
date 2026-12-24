// Package store holds all persistent state: users, sessions, sharing and
// synced entities.
package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"embed"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"time"

	_ "modernc.org/sqlite"
)

//go:embed migrations/*.sql
var migrations embed.FS

var (
	// ErrNotFound also covers things the user may not know exist.
	ErrNotFound = errors.New("not found")
	// ErrForbidden means the user can see the scope but lacks the role.
	ErrForbidden = errors.New("not allowed")
	// ErrLastOwner protects scopes from ending up without an owner.
	ErrLastOwner = errors.New("a scope needs at least one owner")
	// ErrInvalid is a request that makes no sense, whoever sends it.
	ErrInvalid = errors.New("invalid request")
)

// Store is safe for concurrent use.
type Store struct {
	db    *sql.DB
	now   func() time.Time
	clock clock
}

// Open opens the database file, creating or migrating it as needed.
func Open(path string) (*Store, error) {
	q := url.Values{}
	// Every transaction may write, and taking the lock up front is what makes
	// sequence numbers become visible in order.
	q.Set("_txlock", "immediate")
	for _, p := range []string{"busy_timeout(10000)", "journal_mode(WAL)", "synchronous(NORMAL)", "foreign_keys(ON)"} {
		q.Add("_pragma", p)
	}
	db, err := sql.Open("sqlite", (&url.URL{Scheme: "file", Opaque: (&url.URL{Path: path}).EscapedPath(), RawQuery: q.Encode()}).String())
	if err != nil {
		return nil, err
	}
	s := &Store{db: db, now: time.Now}
	if err := s.migrate(); err != nil {
		db.Close()
		return nil, fmt.Errorf("open %s: %w", path, err)
	}
	return s, nil
}

// Close closes the database.
func (s *Store) Close() error { return s.db.Close() }

// Ping reports whether the database is usable.
func (s *Store) Ping(ctx context.Context) error {
	var n int
	return s.db.QueryRowContext(ctx, `SELECT seq FROM sync_state`).Scan(&n)
}

// migrate runs the migrations that the database hasn't had yet. What SQL can't
// do for one is in a function that runs after its file.
func (s *Store) migrate() error {
	inGo := map[string]func(context.Context, *sql.Tx) error{
		"migrations/004_plain_text.sql": s.correctRecipeTexts,
	}
	files, err := fs.Glob(migrations, "migrations/*.sql") // sorted by name
	if err != nil {
		return err
	}
	return s.tx(context.Background(), func(tx *sql.Tx) error {
		var version int
		if err := tx.QueryRow(`PRAGMA user_version`).Scan(&version); err != nil {
			return err
		}
		if version > len(files) {
			return fmt.Errorf("database version %d is newer than this program's %d", version, len(files))
		}
		for i, f := range files[version:] {
			script, err := migrations.ReadFile(f)
			if err != nil {
				return err
			}
			if _, err := tx.Exec(string(script)); err != nil {
				return fmt.Errorf("%s: %w", f, err)
			}
			if f := inGo[f]; f != nil {
				if err := f(context.Background(), tx); err != nil {
					return fmt.Errorf("%s: %w", files[version+i], err)
				}
			}
			if _, err := tx.Exec(fmt.Sprintf(`PRAGMA user_version = %d`, version+i+1)); err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *Store) tx(ctx context.Context, f func(*sql.Tx) error) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := f(tx); err != nil {
		return err
	}
	return tx.Commit()
}

// collect runs a query and scans every row.
func collect[T any](ctx context.Context, tx *sql.Tx, scan func(*sql.Rows, *T) error, query string, args ...any) ([]T, error) {
	rows, err := tx.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []T{}
	for rows.Next() {
		var v T
		if err := scan(rows, &v); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func scanString(r *sql.Rows, s *string) error { return r.Scan(s) }

func newID() string { return rand.Text() }

// newToken returns a secret and the hash to store in its place.
func newToken() (token, hash string) {
	token = rand.Text() + rand.Text()
	return token, hashToken(token)
}

func hashToken(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}
