//go:build !js

package store

import (
	"database/sql"
	"fmt"
	"net/url"

	_ "modernc.org/sqlite"
)

// openDB opens a database file.
func openDB(path string) (*sql.DB, error) {
	q := url.Values{}
	// Every transaction may write, and taking the lock up front is what makes
	// sequence numbers become visible in order.
	q.Set("_txlock", "immediate")
	for _, p := range []string{"busy_timeout(10000)", "journal_mode(WAL)", "synchronous(NORMAL)", "foreign_keys(ON)"} {
		q.Add("_pragma", p)
	}
	return sql.Open("sqlite", (&url.URL{Scheme: "file", Opaque: (&url.URL{Path: path}).EscapedPath(), RawQuery: q.Encode()}).String())
}

func schemaVersion(tx *sql.Tx) (version int, err error) {
	err = tx.QueryRow(`PRAGMA user_version`).Scan(&version)
	return version, err
}

func setSchemaVersion(tx *sql.Tx, version int) error {
	_, err := tx.Exec(fmt.Sprintf(`PRAGMA user_version = %d`, version))
	return err
}
