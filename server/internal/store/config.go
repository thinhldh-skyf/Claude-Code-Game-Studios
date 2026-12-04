package store

import (
	"context"
	"encoding/json"
	"time"
)

// ConfigOverrides returns the admin's overrides of config/game.yaml, keyed by full key.
func (s *Store) ConfigOverrides(ctx context.Context) (map[string]json.RawMessage, error) {
	if s.DB == nil {
		return nil, ErrUnavailable
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT key, value FROM config_overrides`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]json.RawMessage{}
	for rows.Next() {
		var k string
		var v []byte
		if err := rows.Scan(&k, &v); err != nil {
			return nil, err
		}
		out[k] = json.RawMessage(v)
	}
	return out, rows.Err()
}

// OverrideRow is one stored override, with who set it and when.
type OverrideRow struct {
	Key       string          `json:"key"`
	Value     json.RawMessage `json:"value"`
	UpdatedBy string          `json:"updatedBy"`
	UpdatedAt time.Time       `json:"updatedAt"`
}

// ConfigOverrideRows returns every stored override, keyed by full key.
func (s *Store) ConfigOverrideRows(ctx context.Context) (map[string]OverrideRow, error) {
	if s.DB == nil {
		return nil, ErrUnavailable
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT key, value, updated_by, updated_at FROM config_overrides`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]OverrideRow{}
	for rows.Next() {
		var r OverrideRow
		var v []byte
		if err := rows.Scan(&r.Key, &v, &r.UpdatedBy, &r.UpdatedAt); err != nil {
			return nil, err
		}
		r.Value = v
		out[r.Key] = r
	}
	return out, rows.Err()
}

// SetConfigOverride stores an override; the caller has checked it against the schema.
func (s *Store) SetConfigOverride(ctx context.Context, key string, value json.RawMessage, by string) error {
	if s.DB == nil {
		return ErrUnavailable
	}
	_, err := s.DB.ExecContext(ctx, `
		INSERT INTO config_overrides (key, value, updated_by, updated_at) VALUES ($1, $2, $3, now())
		ON CONFLICT (key) DO UPDATE SET value = $2, updated_by = $3, updated_at = now()`, key, []byte(value), by)
	return err
}

// DeleteConfigOverride removes an override (the default applies again). It reports
// whether there was one.
func (s *Store) DeleteConfigOverride(ctx context.Context, key string) (bool, error) {
	if s.DB == nil {
		return false, ErrUnavailable
	}
	res, err := s.DB.ExecContext(ctx, `DELETE FROM config_overrides WHERE key = $1`, key)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}
