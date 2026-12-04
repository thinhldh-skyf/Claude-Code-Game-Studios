package store

// The admin's view of players, their play sessions and save slots, and the few changes
// an admin may make to a player: delete a save, unlock a chapter, reset progress. Each
// change returns what was there before, so the handler can put it in the audit log.

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
)

// PlayerRow is one player in the admin's player table.
type PlayerRow struct {
	ID        uuid.UUID `json:"id"`
	CreatedAt time.Time `json:"createdAt"`
	LastSeen  time.Time `json:"lastSeen"`
	Locale    string    `json:"locale"`
	Sessions  int64     `json:"sessions"`
	PlayMs    int64     `json:"playMs"`
	Saves     int64     `json:"saves"`
	Chapters  int64     `json:"chapters"` // chapters unlocked in the player's progress
}

// Page is one page of a table plus how many rows the whole table has.
type Page[T any] struct {
	Rows  []T   `json:"rows"`
	Total int64 `json:"total"`
}

const playerRowSQL = `
	SELECT p.id, p.created_at,
		GREATEST(p.last_seen_at, coalesce((SELECT max(last_seen_at) FROM play_sessions s WHERE s.player_id = p.id), p.last_seen_at)),
		p.locale,
		(SELECT count(*) FROM play_sessions s WHERE s.player_id = p.id),
		(SELECT coalesce(sum(active_ms), 0) FROM play_sessions s WHERE s.player_id = p.id),
		(SELECT count(*) FROM saves v WHERE v.player_id = p.id),
		coalesce((SELECT CASE WHEN jsonb_typeof(pr.data->'chapters') = 'array' THEN jsonb_array_length(pr.data->'chapters') ELSE 0 END
			FROM progress pr WHERE pr.player_id = p.id), 0)
	FROM players p`

func scanPlayerRow(row interface{ Scan(...any) error }) (PlayerRow, error) {
	var p PlayerRow
	err := row.Scan(&p.ID, &p.CreatedAt, &p.LastSeen, &p.Locale, &p.Sessions, &p.PlayMs, &p.Saves, &p.Chapters)
	if errors.Is(err, sql.ErrNoRows) {
		return p, ErrNotFound
	}
	return p, err
}

// Players lists players, most recently created first; idPrefix (lower-case hex and
// dashes, checked by the caller) filters by the start of the id.
func (s *Store) Players(ctx context.Context, idPrefix string, limit, offset int) (Page[PlayerRow], error) {
	out := Page[PlayerRow]{Rows: []PlayerRow{}}
	if s.DB == nil {
		return out, ErrUnavailable
	}
	if err := s.DB.QueryRowContext(ctx, `SELECT count(*) FROM players WHERE ($1 = '' OR id::text LIKE $1 || '%')`, idPrefix).Scan(&out.Total); err != nil {
		return out, err
	}
	rows, err := s.DB.QueryContext(ctx, playerRowSQL+`
		WHERE ($1 = '' OR p.id::text LIKE $1 || '%')
		ORDER BY p.created_at DESC, p.id LIMIT $2 OFFSET $3`, idPrefix, limit, offset)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		p, err := scanPlayerRow(rows)
		if err != nil {
			return out, err
		}
		out.Rows = append(out.Rows, p)
	}
	return out, rows.Err()
}

// SaveRow is a save slot's summary; Bytes is the size of its data.
type SaveRow struct {
	Player    uuid.UUID `json:"player"`
	Slot      int       `json:"slot"`
	Label     string    `json:"label"`
	Chapter   string    `json:"chapter"`
	UpdatedAt time.Time `json:"updatedAt"`
	Bytes     int64     `json:"bytes"`
}

// PlaySession is one row of play_sessions, plus how many events it sent.
type PlaySession struct {
	ID       uuid.UUID  `json:"id"`
	Player   uuid.UUID  `json:"player"`
	Started  time.Time  `json:"started"`
	LastSeen time.Time  `json:"lastSeen"`
	Ended    *time.Time `json:"ended,omitempty"`
	ActiveMs int64      `json:"activeMs"`
	Locale   string     `json:"locale"`
	Device   string     `json:"device"`
	Viewport string     `json:"viewport"`
	Version  string     `json:"version"`
	Events   int64      `json:"events"`
}

// PlayerDetail is everything the admin sees about one player.
type PlayerDetail struct {
	PlayerRow
	Progress   json.RawMessage `json:"progress"`
	Settings   json.RawMessage `json:"settings"`
	SaveSlots  []SaveRow       `json:"saveSlots"`
	Endings    []string        `json:"endings"`
	Collection []string        `json:"collection"`
	Recent     []PlaySession   `json:"recentSessions"`
}

// PlayerDetail reads one player; ErrNotFound if there is no such player.
func (s *Store) PlayerDetail(ctx context.Context, id uuid.UUID, recent int) (PlayerDetail, error) {
	var d PlayerDetail
	if s.DB == nil {
		return d, ErrUnavailable
	}
	var err error
	if d.PlayerRow, err = scanPlayerRow(s.DB.QueryRowContext(ctx, playerRowSQL+` WHERE p.id = $1`, id)); err != nil {
		return d, err
	}
	if d.Progress, err = s.GetProgress(ctx, id); err != nil {
		return d, err
	}
	if d.Settings, err = s.GetSettings(ctx, id); err != nil {
		return d, err
	}
	if d.Endings, err = s.ListEndings(ctx, id); err != nil {
		return d, err
	}
	if d.Collection, err = s.ListCollection(ctx, id); err != nil {
		return d, err
	}
	saves, err := s.Saves(ctx, id, "", 1000, 0)
	if err != nil {
		return d, err
	}
	d.SaveSlots = saves.Rows
	sess, err := s.Sessions(ctx, SessionFilter{Player: id}, recent, 0)
	if err != nil {
		return d, err
	}
	d.Recent = sess.Rows
	return d, nil
}

// SessionFilter narrows the sessions table: by player, and/or by start time.
type SessionFilter struct {
	Player uuid.UUID // uuid.Nil = every player
	Range  *Range    // nil = all time
}

// Sessions lists play sessions, newest first.
func (s *Store) Sessions(ctx context.Context, f SessionFilter, limit, offset int) (Page[PlaySession], error) {
	out := Page[PlaySession]{Rows: []PlaySession{}}
	if s.DB == nil {
		return out, ErrUnavailable
	}
	var from, to any
	if f.Range != nil {
		from, to = f.Range.From, f.Range.To
	}
	var player any
	if f.Player != uuid.Nil {
		player = f.Player
	}
	const where = ` WHERE ($1::uuid IS NULL OR ps.player_id = $1) AND ($2::timestamptz IS NULL OR ps.started_at >= $2) AND ($3::timestamptz IS NULL OR ps.started_at < $3)`
	if err := s.DB.QueryRowContext(ctx, `SELECT count(*) FROM play_sessions ps`+where, player, from, to).Scan(&out.Total); err != nil {
		return out, err
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT ps.id, ps.player_id, ps.started_at, ps.last_seen_at, ps.ended_at, ps.active_ms,
			ps.locale, ps.device, ps.viewport, ps.version,
			(SELECT count(*) FROM events e WHERE e.session_id = ps.id)
		FROM play_sessions ps`+where+`
		ORDER BY ps.started_at DESC, ps.id LIMIT $4 OFFSET $5`, player, from, to, limit, offset)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var p PlaySession
		var ended sql.NullTime
		if err := rows.Scan(&p.ID, &p.Player, &p.Started, &p.LastSeen, &ended, &p.ActiveMs, &p.Locale, &p.Device, &p.Viewport, &p.Version, &p.Events); err != nil {
			return out, err
		}
		if ended.Valid {
			p.Ended = &ended.Time
		}
		out.Rows = append(out.Rows, p)
	}
	return out, rows.Err()
}

// Saves lists save slots, most recently written first: one player's (pid set) or
// everyone's, optionally only those in a chapter.
func (s *Store) Saves(ctx context.Context, pid uuid.UUID, chapter string, limit, offset int) (Page[SaveRow], error) {
	out := Page[SaveRow]{Rows: []SaveRow{}}
	if s.DB == nil {
		return out, ErrUnavailable
	}
	var player any
	if pid != uuid.Nil {
		player = pid
	}
	const where = ` WHERE ($1::uuid IS NULL OR player_id = $1) AND ($2 = '' OR chapter = $2)`
	if err := s.DB.QueryRowContext(ctx, `SELECT count(*) FROM saves`+where, player, chapter).Scan(&out.Total); err != nil {
		return out, err
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT player_id, slot, coalesce(label, ''), coalesce(chapter, ''), updated_at, octet_length(data::text)
		FROM saves`+where+` ORDER BY updated_at DESC, player_id, slot LIMIT $3 OFFSET $4`, player, chapter, limit, offset)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var r SaveRow
		if err := rows.Scan(&r.Player, &r.Slot, &r.Label, &r.Chapter, &r.UpdatedAt, &r.Bytes); err != nil {
			return out, err
		}
		out.Rows = append(out.Rows, r)
	}
	return out, rows.Err()
}

// DeletedSave is a save as it was, returned by DeleteSaveReturning for the audit log.
type DeletedSave struct {
	Slot      int             `json:"slot"`
	Label     string          `json:"label"`
	Chapter   string          `json:"chapter"`
	UpdatedAt time.Time       `json:"updatedAt"`
	Data      json.RawMessage `json:"data"`
}

// DeleteSaveReturning deletes one save and returns it; ErrNotFound if the slot is empty.
func (s *Store) DeleteSaveReturning(ctx context.Context, pid uuid.UUID, slot int) (DeletedSave, error) {
	var d DeletedSave
	if s.DB == nil {
		return d, ErrUnavailable
	}
	var data []byte
	err := s.DB.QueryRowContext(ctx, `
		DELETE FROM saves WHERE player_id = $1 AND slot = $2
		RETURNING slot, coalesce(label, ''), coalesce(chapter, ''), updated_at, data`, pid, slot).Scan(
		&d.Slot, &d.Label, &d.Chapter, &d.UpdatedAt, &data)
	if errors.Is(err, sql.ErrNoRows) {
		return d, ErrNotFound
	}
	d.Data = data
	return d, err
}

func (s *Store) playerExists(ctx context.Context, q interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, pid uuid.UUID) error {
	var one int
	err := q.QueryRowContext(ctx, `SELECT 1 FROM players WHERE id = $1`, pid).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

// UnlockChapter adds a chapter to the player's progress (a no-op if it is already
// there) and returns the progress before and after. ErrNotFound if no such player.
func (s *Store) UnlockChapter(ctx context.Context, pid uuid.UUID, chapter string) (before, after json.RawMessage, err error) {
	if s.DB == nil {
		return nil, nil, ErrUnavailable
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, nil, err
	}
	defer func() { _ = tx.Rollback() }()
	if err := s.playerExists(ctx, tx, pid); err != nil {
		return nil, nil, err
	}
	var b []byte
	err = tx.QueryRowContext(ctx, `SELECT data FROM progress WHERE player_id = $1 FOR UPDATE`, pid).Scan(&b)
	if errors.Is(err, sql.ErrNoRows) {
		b, err = []byte(`{}`), nil
	}
	if err != nil {
		return nil, nil, err
	}
	var a []byte
	err = tx.QueryRowContext(ctx, `
		INSERT INTO progress (player_id, data, updated_at)
		VALUES ($1, jsonb_build_object('chapters', jsonb_build_array($2::text)), now())
		ON CONFLICT (player_id) DO UPDATE SET updated_at = now(), data = jsonb_set(progress.data, '{chapters}',
			CASE
				WHEN jsonb_typeof(progress.data->'chapters') <> 'array' OR progress.data->'chapters' IS NULL THEN jsonb_build_array($2::text)
				WHEN progress.data->'chapters' ? $2::text THEN progress.data->'chapters'
				ELSE (progress.data->'chapters') || to_jsonb($2::text)
			END)
		RETURNING data`, pid, chapter).Scan(&a)
	if err != nil {
		return nil, nil, err
	}
	return b, a, tx.Commit()
}

// ProgressSnapshot is what ResetProgress removed.
type ProgressSnapshot struct {
	Progress   json.RawMessage `json:"progress"`
	Endings    []string        `json:"endings"`
	Collection []string        `json:"collection"`
}

// ResetProgress deletes a player's chapter progress, endings and collection (not their
// saves or settings) and returns what was removed. ErrNotFound if no such player.
func (s *Store) ResetProgress(ctx context.Context, pid uuid.UUID) (ProgressSnapshot, error) {
	var snap ProgressSnapshot
	if s.DB == nil {
		return snap, ErrUnavailable
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return snap, err
	}
	defer func() { _ = tx.Rollback() }()
	if err := s.playerExists(ctx, tx, pid); err != nil {
		return snap, err
	}
	var b []byte
	err = tx.QueryRowContext(ctx, `DELETE FROM progress WHERE player_id = $1 RETURNING data`, pid).Scan(&b)
	if errors.Is(err, sql.ErrNoRows) {
		b, err = []byte(`{}`), nil
	}
	if err != nil {
		return snap, err
	}
	snap.Progress = b
	for _, x := range []struct {
		q    string
		into *[]string
	}{
		{`DELETE FROM endings WHERE player_id = $1 RETURNING ending_id`, &snap.Endings},
		{`DELETE FROM collection_items WHERE player_id = $1 RETURNING item_id`, &snap.Collection},
	} {
		rows, err := tx.QueryContext(ctx, x.q, pid)
		if err != nil {
			return snap, err
		}
		*x.into = []string{}
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return snap, err
			}
			*x.into = append(*x.into, id)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return snap, err
		}
	}
	return snap, tx.Commit()
}
