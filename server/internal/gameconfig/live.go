package gameconfig

import (
	"context"
	"encoding/json"
	"log/slog"
	"sync"
	"time"
)

// OverrideSource reads the admin's overrides, keyed by full key. It returns an error
// when the database is down; the defaults then apply.
type OverrideSource func(ctx context.Context) (map[string]json.RawMessage, error)

// Live is the merged config the server uses and serves: the defaults plus the current
// overrides, refreshed on Refresh (after an admin change) and on a timer, so a change
// made by another server instance shows up too.
type Live struct {
	Schema *Schema
	source OverrideSource
	mu     sync.RWMutex
	cur    Values
}

// NewLive starts at the defaults; call Refresh to read the overrides.
func NewLive(s *Schema, src OverrideSource) *Live {
	return &Live{Schema: s, source: src, cur: s.Defaults()}
}

// Current is the merged values. The map is shared: read it, never write to it.
func (l *Live) Current() Values {
	l.mu.RLock()
	defer l.mu.RUnlock()
	return l.cur
}

// Refresh re-reads the overrides and merges them. If they cannot be read the previous
// values stay (a database blip must not reset an admin's changes to the defaults).
func (l *Live) Refresh(ctx context.Context) {
	if l.source == nil {
		return
	}
	o, err := l.source(ctx)
	if err != nil {
		slog.Debug("game config: overrides unavailable, keeping current values", "err", err)
		return
	}
	v, skipped := l.Schema.Merge(o)
	for _, e := range skipped {
		slog.Warn("game config", "err", e)
	}
	l.mu.Lock()
	l.cur = v
	l.mu.Unlock()
}

// Run refreshes every interval until ctx ends. An interval of 0 or less does nothing.
func (l *Live) Run(ctx context.Context, every time.Duration) {
	if every <= 0 {
		return
	}
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			l.Refresh(ctx)
		}
	}
}
