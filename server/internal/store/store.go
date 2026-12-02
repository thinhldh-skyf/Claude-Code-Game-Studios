// Package store is the Postgres persistence layer. It degrades gracefully: if the
// database is unreachable the server still boots (Store.DB == nil) and the HTTP
// layer returns 503 for persistence calls so the client can fall back to
// localStorage. All game state is stored as JSONB.
package store

import (
	"context"
	"database/sql"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	_ "github.com/lib/pq"
)

//go:embed migrations/*.sql
var migrationsFS embed.FS

var ErrUnavailable = errors.New("store: database unavailable")

type Store struct {
	DB *sql.DB // nil when Postgres is unreachable
}

// Open dials Postgres. A failed connection is non-fatal; the caller checks
// Store.Healthy(). migrate runs the embedded SQL when automigrate is true.
func Open(ctx context.Context, dsn string, automigrate bool) *Store {
	s := &Store{}
	db, err := sql.Open("postgres", dsn)
	if err != nil {
		slog.Warn("postgres config invalid, persistence disabled", "err", err)
		return s
	}
	db.SetMaxOpenConns(20)
	db.SetMaxIdleConns(5)
	db.SetConnMaxLifetime(time.Hour)

	pctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	if err := db.PingContext(pctx); err != nil {
		slog.Warn("postgres unreachable, persistence disabled (client will use localStorage)", "err", err)
		_ = db.Close()
		return s
	}
	slog.Info("postgres connected")
	s.DB = db
	if automigrate {
		if err := s.migrate(ctx); err != nil {
			slog.Error("migration failed", "err", err)
		}
	}
	return s
}

func (s *Store) Healthy() bool { return s.DB != nil }

func (s *Store) Close() error {
	if s.DB != nil {
		return s.DB.Close()
	}
	return nil
}

func (s *Store) migrate(ctx context.Context) error {
	entries, err := migrationsFS.ReadDir("migrations")
	if err != nil {
		return err
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".sql") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	for _, n := range names {
		b, err := migrationsFS.ReadFile("migrations/" + n)
		if err != nil {
			return err
		}
		if _, err := s.DB.ExecContext(ctx, string(b)); err != nil {
			return fmt.Errorf("migration %s: %w", n, err)
		}
		slog.Info("migration applied", "file", n)
	}
	return nil
}

// ---- Players ----

func (s *Store) EnsurePlayer(ctx context.Context, id uuid.UUID, locale string) error {
	if s.DB == nil {
		return ErrUnavailable
	}
	_, err := s.DB.ExecContext(ctx, `
		INSERT INTO players (id, locale) VALUES ($1, $2)
		ON CONFLICT (id) DO UPDATE SET last_seen_at = now()`, id, locale)
	return err
}

// ---- Settings ----

func (s *Store) GetSettings(ctx context.Context, pid uuid.UUID) (json.RawMessage, error) {
	if s.DB == nil {
		return nil, ErrUnavailable
	}
	var data []byte
	err := s.DB.QueryRowContext(ctx, `SELECT data FROM settings WHERE player_id=$1`, pid).Scan(&data)
	if err == sql.ErrNoRows {
		return json.RawMessage(`{}`), nil
	}
	return json.RawMessage(data), err
}

func (s *Store) PutSettings(ctx context.Context, pid uuid.UUID, data json.RawMessage) error {
	if s.DB == nil {
		return ErrUnavailable
	}
	_, err := s.DB.ExecContext(ctx, `
		INSERT INTO settings (player_id, data, updated_at) VALUES ($1, $2, now())
		ON CONFLICT (player_id) DO UPDATE SET data=$2, updated_at=now()`, pid, []byte(data))
	return err
}

// ---- Saves ----

type SaveMeta struct {
	Slot      int       `json:"slot"`
	Label     string    `json:"label"`
	Chapter   string    `json:"chapter"`
	UpdatedAt time.Time `json:"updatedAt"`
}

func (s *Store) ListSaves(ctx context.Context, pid uuid.UUID) ([]SaveMeta, error) {
	if s.DB == nil {
		return nil, ErrUnavailable
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT slot, COALESCE(label,''), COALESCE(chapter,''), updated_at
		FROM saves WHERE player_id=$1 ORDER BY slot`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SaveMeta{}
	for rows.Next() {
		var m SaveMeta
		if err := rows.Scan(&m.Slot, &m.Label, &m.Chapter, &m.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *Store) GetSave(ctx context.Context, pid uuid.UUID, slot int) (json.RawMessage, error) {
	if s.DB == nil {
		return nil, ErrUnavailable
	}
	var data []byte
	err := s.DB.QueryRowContext(ctx, `SELECT data FROM saves WHERE player_id=$1 AND slot=$2`, pid, slot).Scan(&data)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return json.RawMessage(data), err
}

func (s *Store) PutSave(ctx context.Context, pid uuid.UUID, slot int, label, chapter string, data json.RawMessage) error {
	if s.DB == nil {
		return ErrUnavailable
	}
	_, err := s.DB.ExecContext(ctx, `
		INSERT INTO saves (player_id, slot, label, chapter, data, updated_at)
		VALUES ($1, $2, $3, $4, $5, now())
		ON CONFLICT (player_id, slot) DO UPDATE SET label=$3, chapter=$4, data=$5, updated_at=now()`,
		pid, slot, label, chapter, []byte(data))
	return err
}

func (s *Store) DeleteSave(ctx context.Context, pid uuid.UUID, slot int) error {
	if s.DB == nil {
		return ErrUnavailable
	}
	_, err := s.DB.ExecContext(ctx, `DELETE FROM saves WHERE player_id=$1 AND slot=$2`, pid, slot)
	return err
}

// ---- Progress ----

func (s *Store) GetProgress(ctx context.Context, pid uuid.UUID) (json.RawMessage, error) {
	if s.DB == nil {
		return nil, ErrUnavailable
	}
	var data []byte
	err := s.DB.QueryRowContext(ctx, `SELECT data FROM progress WHERE player_id=$1`, pid).Scan(&data)
	if err == sql.ErrNoRows {
		return json.RawMessage(`{}`), nil
	}
	return json.RawMessage(data), err
}

func (s *Store) PutProgress(ctx context.Context, pid uuid.UUID, data json.RawMessage) error {
	if s.DB == nil {
		return ErrUnavailable
	}
	_, err := s.DB.ExecContext(ctx, `
		INSERT INTO progress (player_id, data, updated_at) VALUES ($1, $2, now())
		ON CONFLICT (player_id) DO UPDATE SET data=$2, updated_at=now()`, pid, []byte(data))
	return err
}

// ---- Collection & Endings ----

func (s *Store) ListCollection(ctx context.Context, pid uuid.UUID) ([]string, error) {
	return s.listIDs(ctx, `SELECT item_id FROM collection_items WHERE player_id=$1 ORDER BY unlocked_at`, pid)
}

func (s *Store) UnlockCollection(ctx context.Context, pid uuid.UUID, itemID string) error {
	if s.DB == nil {
		return ErrUnavailable
	}
	_, err := s.DB.ExecContext(ctx, `
		INSERT INTO collection_items (player_id, item_id) VALUES ($1, $2)
		ON CONFLICT DO NOTHING`, pid, itemID)
	return err
}

func (s *Store) ListEndings(ctx context.Context, pid uuid.UUID) ([]string, error) {
	return s.listIDs(ctx, `SELECT ending_id FROM endings WHERE player_id=$1 ORDER BY unlocked_at`, pid)
}

func (s *Store) UnlockEnding(ctx context.Context, pid uuid.UUID, endingID string) error {
	if s.DB == nil {
		return ErrUnavailable
	}
	_, err := s.DB.ExecContext(ctx, `
		INSERT INTO endings (player_id, ending_id) VALUES ($1, $2)
		ON CONFLICT DO NOTHING`, pid, endingID)
	return err
}

func (s *Store) listIDs(ctx context.Context, q string, pid uuid.UUID) ([]string, error) {
	if s.DB == nil {
		return nil, ErrUnavailable
	}
	rows, err := s.DB.QueryContext(ctx, q, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}
