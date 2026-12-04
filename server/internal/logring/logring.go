// Package logring keeps the server's most recent log lines in memory for the admin's
// Logs and Realtime pages. Its slog handler records each line, then passes it on to the
// real handler (stdout), so the log file is unchanged. Lines are numbered: a reader
// asks for the lines after the last number it saw.
package logring

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"
)

// Line is one log line.
type Line struct {
	Seq   uint64            `json:"seq"`
	At    time.Time         `json:"at"`
	Level string            `json:"level"` // DEBUG | INFO | WARN | ERROR
	Msg   string            `json:"msg"`
	Attrs map[string]string `json:"attrs,omitempty"`
}

// Ring holds the last cap lines. Safe for concurrent use.
type Ring struct {
	mu   sync.Mutex
	buf  []Line // circular; next is where the next line goes
	next int
	full bool
	seq  uint64
}

// New makes a ring for n lines (at least 1).
func New(n int) *Ring {
	if n < 1 {
		n = 1
	}
	return &Ring{buf: make([]Line, n)}
}

// Add stores a line and gives it the next number.
func (r *Ring) Add(l Line) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.seq++
	l.Seq = r.seq
	r.buf[r.next] = l
	r.next = (r.next + 1) % len(r.buf)
	if r.next == 0 {
		r.full = true
	}
}

// Resize keeps the newest lines that fit in n.
func (r *Ring) Resize(n int) {
	if n < 1 {
		n = 1
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	all := r.ordered()
	if len(all) > n {
		all = all[len(all)-n:]
	}
	r.buf = make([]Line, n)
	copy(r.buf, all)
	r.next = len(all) % n
	r.full = len(all) == n
}

// ordered is every stored line, oldest first. Callers hold mu.
func (r *Ring) ordered() []Line {
	if !r.full {
		return append([]Line(nil), r.buf[:r.next]...)
	}
	return append(append([]Line(nil), r.buf[r.next:]...), r.buf[:r.next]...)
}

// Filter selects lines: at or above MinLevel, containing Text (in the message or an
// attribute, ignoring case), numbered after After and before Before (0 = no bound).
type Filter struct {
	MinLevel slog.Level
	Text     string
	After    uint64
	Before   uint64
}

func (f Filter) match(l Line) bool {
	if l.Seq <= f.After || (f.Before > 0 && l.Seq >= f.Before) || levelOf(l.Level) < f.MinLevel {
		return false
	}
	if f.Text == "" {
		return true
	}
	t := strings.ToLower(f.Text)
	if strings.Contains(strings.ToLower(l.Msg), t) {
		return true
	}
	for k, v := range l.Attrs {
		if strings.Contains(strings.ToLower(k+"="+v), t) {
			return true
		}
	}
	return false
}

// Newest returns up to limit matching lines, newest first (for the Logs page, paged
// backwards with Before).
func (r *Ring) Newest(f Filter, limit int) []Line {
	r.mu.Lock()
	all := r.ordered()
	r.mu.Unlock()
	out := []Line{}
	for i := len(all) - 1; i >= 0 && len(out) < limit; i-- {
		if f.match(all[i]) {
			out = append(out, all[i])
		}
	}
	return out
}

// Since returns up to limit matching lines numbered after f.After, oldest first (for
// the Realtime page, which asks for what is new each tick). If more matched, the
// newest limit are returned: a reader that falls behind skips ahead.
func (r *Ring) Since(f Filter, limit int) []Line {
	r.mu.Lock()
	all := r.ordered()
	r.mu.Unlock()
	out := []Line{}
	for _, l := range all {
		if f.match(l) {
			out = append(out, l)
		}
	}
	if len(out) > limit {
		out = out[len(out)-limit:]
	}
	return out
}

// Last is the number of the newest line (0 if none yet).
func (r *Ring) Last() uint64 {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.seq
}

// ParseLevel reads "debug", "info", "warn" or "error" (any case); "" is debug.
func ParseLevel(s string) (slog.Level, error) {
	switch strings.ToLower(s) {
	case "", "debug":
		return slog.LevelDebug, nil
	case "info":
		return slog.LevelInfo, nil
	case "warn", "warning":
		return slog.LevelWarn, nil
	case "error":
		return slog.LevelError, nil
	}
	return 0, fmt.Errorf("level %q is not debug, info, warn or error", s)
}

func levelOf(s string) slog.Level {
	l, _ := ParseLevel(s)
	return l
}

// Handler records every line next would write, then passes it to next.
func (r *Ring) Handler(next slog.Handler) slog.Handler {
	return &handler{ring: r, next: next}
}

type handler struct {
	ring   *Ring
	next   slog.Handler
	attrs  []slog.Attr
	prefix string // the open groups, "a.b."
}

func (h *handler) Enabled(ctx context.Context, l slog.Level) bool { return h.next.Enabled(ctx, l) }

func (h *handler) Handle(ctx context.Context, rec slog.Record) error {
	l := Line{At: rec.Time, Level: rec.Level.String(), Msg: rec.Message}
	if len(h.attrs) > 0 || rec.NumAttrs() > 0 {
		l.Attrs = map[string]string{}
		for _, a := range h.attrs {
			flatten(l.Attrs, "", a)
		}
		rec.Attrs(func(a slog.Attr) bool {
			flatten(l.Attrs, h.prefix, a)
			return true
		})
	}
	h.ring.Add(l)
	return h.next.Handle(ctx, rec)
}

func (h *handler) WithAttrs(as []slog.Attr) slog.Handler {
	c := *h
	c.attrs = append([]slog.Attr(nil), h.attrs...)
	for _, a := range as {
		c.attrs = append(c.attrs, slog.Attr{Key: h.prefix + a.Key, Value: a.Value})
	}
	c.next = h.next.WithAttrs(as)
	return &c
}

func (h *handler) WithGroup(name string) slog.Handler {
	if name == "" {
		return h
	}
	c := *h
	c.prefix = h.prefix + name + "."
	c.next = h.next.WithGroup(name)
	return &c
}

func flatten(into map[string]string, prefix string, a slog.Attr) {
	v := a.Value.Resolve()
	if v.Kind() == slog.KindGroup {
		p := prefix
		if a.Key != "" {
			p += a.Key + "."
		}
		for _, g := range v.Group() {
			flatten(into, p, g)
		}
		return
	}
	s := v.String()
	if len(s) > 500 {
		s = s[:500] + "…"
	}
	into[prefix+a.Key] = s
}
