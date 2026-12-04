package store

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"

	"github.com/hinhnhan/server/internal/telemetry"
)

// ErrNotYourSession: the session id is already another player's.
var ErrNotYourSession = errors.New("store: session belongs to another player")

// RecordBatch stores one checked send: it creates or updates the play session, then
// adds the events, in one transaction. Play time only grows, and never past the time
// since the session started (plus a minute for clock drift).
func (s *Store) RecordBatch(ctx context.Context, pid uuid.UUID, c telemetry.Clean) error {
	if s.DB == nil {
		return ErrUnavailable
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	// The player row may be missing if the session cookie was made while Postgres was down.
	if _, err := tx.ExecContext(ctx, `INSERT INTO players (id) VALUES ($1) ON CONFLICT DO NOTHING`, pid); err != nil {
		return err
	}
	res, err := tx.ExecContext(ctx, `
		INSERT INTO play_sessions (id, player_id, locale, device, viewport, version, active_ms, ended_at)
		VALUES ($1, $2, $3, $4, $5, $6, LEAST($7::bigint, 60000), CASE WHEN $8 THEN now() END)
		ON CONFLICT (id) DO UPDATE SET
			last_seen_at = now(),
			active_ms = GREATEST(play_sessions.active_ms,
				LEAST($7::bigint, (EXTRACT(EPOCH FROM now() - play_sessions.started_at) * 1000)::bigint + 60000)),
			ended_at = CASE WHEN $8 THEN now() ELSE play_sessions.ended_at END,
			locale = COALESCE(NULLIF($3, ''), play_sessions.locale),
			device = COALESCE(NULLIF($4, ''), play_sessions.device),
			viewport = COALESCE(NULLIF($5, ''), play_sessions.viewport)
		WHERE play_sessions.player_id = $2`,
		c.Session, pid, c.Locale, c.Device, c.Viewport, c.Version, c.ActiveMs, c.Ended)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotYourSession
	}
	if len(c.Events) > 0 {
		stmt, err := tx.PrepareContext(ctx, `
			INSERT INTO events (session_id, player_id, at, type, chapter, scene, puzzle, data)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`)
		if err != nil {
			return err
		}
		defer stmt.Close()
		for _, e := range c.Events {
			if _, err := stmt.ExecContext(ctx, c.Session, pid, time.UnixMilli(e.At), e.Type, e.Chapter, e.Scene, e.Puzzle, []byte(e.Data)); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}

// PurgeTelemetry deletes events older than before, and sessions last seen before it
// (their remaining events go with them). It returns how many of each were deleted.
func (s *Store) PurgeTelemetry(ctx context.Context, before time.Time) (events, sessions int64, err error) {
	if s.DB == nil {
		return 0, 0, ErrUnavailable
	}
	res, err := s.DB.ExecContext(ctx, `DELETE FROM events WHERE at < $1`, before)
	if err != nil {
		return 0, 0, err
	}
	events, _ = res.RowsAffected()
	res, err = s.DB.ExecContext(ctx, `DELETE FROM play_sessions WHERE last_seen_at < $1`, before)
	if err != nil {
		return events, 0, err
	}
	sessions, _ = res.RowsAffected()
	return events, sessions, nil
}
