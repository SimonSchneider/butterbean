package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// Feed is what was last read from a store chain's website.
type Feed struct {
	Data      json.RawMessage // nil until read successfully
	FetchedAt time.Time
	RetryAt   time.Time // zero unless the last attempt failed
}

// Feed returns the zero Feed for what was never read. An empty branch stands
// for the chain's list of branches.
func (s *Store) Feed(ctx context.Context, chain, branch string) (Feed, error) {
	var data []byte
	var fetched, retry sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT data, fetched_at, retry_at FROM feeds WHERE chain = ? AND branch = ?`, chain, branch).
		Scan(&data, &fetched, &retry)
	if errors.Is(err, sql.ErrNoRows) {
		return Feed{}, nil
	}
	f := Feed{Data: data}
	if fetched.Valid {
		f.FetchedAt = time.UnixMilli(fetched.Int64)
	}
	if retry.Valid {
		f.RetryAt = time.UnixMilli(retry.Int64)
	}
	return f, err
}

// SaveFeed replaces a feed after reading it successfully.
func (s *Store) SaveFeed(ctx context.Context, chain, branch string, data json.RawMessage, now time.Time) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO feeds (chain, branch, data, fetched_at) VALUES (?, ?, ?, ?)
		ON CONFLICT DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at, retry_at = NULL`,
		chain, branch, string(data), now.UnixMilli())
	return err
}

// FailFeed notes a failed attempt, keeping what was read before.
func (s *Store) FailFeed(ctx context.Context, chain, branch string, retryAt time.Time) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO feeds (chain, branch, retry_at) VALUES (?, ?, ?)
		ON CONFLICT DO UPDATE SET retry_at = excluded.retry_at`,
		chain, branch, retryAt.UnixMilli())
	return err
}

// ChosenBranches lists the branches of a chain that anyone's list uses. The
// ids come from users and may not exist.
func (s *Store) ChosenBranches(ctx context.Context, chain string) ([]string, error) {
	var out []string
	err := s.tx(ctx, func(tx *sql.Tx) (err error) {
		out, err = collect(ctx, tx, scanString, `
			SELECT DISTINCT e.fields ->> 'branch' AS branch
			FROM entities e JOIN scopes s ON s.id = e.scope_id AND s.deleted_at IS NULL
			WHERE e.type = 'shop' AND NOT e.deleted AND e.fields ->> 'chain' = ? AND branch <> ''
			ORDER BY branch`, chain)
		return err
	})
	return out, err
}

// CountFeeds counts how many of a chain's feeds were read since a time.
func (s *Store) CountFeeds(ctx context.Context, chain string, since time.Time) (int, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT count(*) FROM feeds WHERE chain = ? AND fetched_at >= ?`, chain, since.UnixMilli()).Scan(&n)
	return n, err
}
