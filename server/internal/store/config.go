package store

import (
	"context"
	"encoding/json"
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
