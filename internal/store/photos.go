package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// Photo is an image in a format that browsers show.
type Photo struct {
	Type string // MIME type
	Data []byte
}

// unusedPhotoTTL is how long a photo outlives its last recipe. Deleting a
// recipe can be undone, and a device may be offline for a while between
// uploading a photo and saying what it belongs to.
const unusedPhotoTTL = 30 * 24 * time.Hour

const usersWithPhoto = `
	SELECT DISTINCT a.user_id FROM entities e JOIN access a ON a.scope_id = e.scope_id
	WHERE e.type = 'recipe' AND NOT e.deleted AND json_extract(e.fields, '$.photo') = ?`

// noteUnusedPhotos takes the time.
const noteUnusedPhotos = `
	WITH used AS (
		SELECT json_extract(e.fields, '$.photo') AS id
		FROM entities e JOIN scopes s ON s.id = e.scope_id
		WHERE e.type = 'recipe' AND NOT e.deleted AND s.deleted_at IS NULL AND json_extract(e.fields, '$.photo') IS NOT NULL
	)
	UPDATE photos SET unused_since = CASE WHEN unused_since IS NULL THEN ? END
	WHERE (unused_since IS NULL) = (id NOT IN (SELECT id FROM used))`

// AddPhoto keeps a photo under an id that the device made up. A photo never
// changes, so adding it again does nothing. It returns the users who can see a
// recipe with this photo, and may have looked for it already.
func (s *Store) AddPhoto(ctx context.Context, id string, p Photo) (affected []string, err error) {
	if !idPattern.MatchString(id) {
		return nil, ErrInvalid
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `INSERT INTO photos (id, type, created_at, data) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`,
			id, p.Type, s.now().UnixMilli(), p.Data); err != nil {
			return err
		}
		affected, err = collect(ctx, tx, scanString, usersWithPhoto, id)
		return err
	})
	return affected, err
}

// Photo returns a photo to anyone who knows its id. The ids are random, so
// only those who have seen a recipe with the photo do.
func (s *Store) Photo(ctx context.Context, id string) (Photo, error) {
	var p Photo
	err := s.db.QueryRowContext(ctx, `SELECT type, data FROM photos WHERE id = ?`, id).Scan(&p.Type, &p.Data)
	if errors.Is(err, sql.ErrNoRows) {
		return p, ErrNotFound
	}
	return p, err
}

// DeleteUnusedPhotos deletes photos that no recipe has had for a while. It
// has to run regularly, as it's also what notices that a photo isn't used.
func (s *Store) DeleteUnusedPhotos(ctx context.Context) error {
	now := s.now()
	return s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, noteUnusedPhotos, now.UnixMilli()); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `DELETE FROM photos WHERE unused_since < ?`, now.Add(-unusedPhotoTTL).UnixMilli())
		return err
	})
}
