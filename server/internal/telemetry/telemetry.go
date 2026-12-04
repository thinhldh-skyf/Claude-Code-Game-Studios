// Package telemetry checks the play data the game sends (POST /api/events) before it is
// stored: which event types exist, what an id may look like, how far a client clock is
// trusted, and how much one player may send. Pure: no database, no clock of its own.
package telemetry

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sync"
	"time"

	"github.com/google/uuid"
)

// Types are the events the game sends. Adding one is a code change on both sides (the
// client's telemetry.ts EventType mirrors this list); the admin's charts read them.
var Types = map[string]bool{
	"session_start": true, // boot finished
	"heartbeat":     true, // still playing; meta carries the play time so far
	"session_end":   true, // the page is closing
	"chapter_start": true, // new chapter (new game, chapter select, or the previous chapter's end)
	"chapter_end":   true, // a chapter's ending continued to the next chapter or chapter select
	"scene_enter":   true,
	"puzzle_open":   true,
	"puzzle_wrong":  true,
	"puzzle_solve":  true, // data.first: the first time this save solved it
	"puzzle_close":  true, // closed without solving
	"hint":          true, // data.level (1-based), data.free
	"error":         true, // data.message, data.where
}

// Event is one thing that happened, as the game sends it.
type Event struct {
	Type    string          `json:"type"`
	At      int64           `json:"at"` // client time, unix ms
	Chapter string          `json:"chapter,omitempty"`
	Scene   string          `json:"scene,omitempty"`
	Puzzle  string          `json:"puzzle,omitempty"`
	Data    json.RawMessage `json:"data,omitempty"`
}

// Meta describes the session; every send carries it, so the first one to arrive
// creates the session row whichever it is.
type Meta struct {
	Locale    string `json:"locale"`
	ViewportW int    `json:"viewportW"`
	ViewportH int    `json:"viewportH"`
	Version   string `json:"version"`
	ActiveMs  int64  `json:"activeMs"` // play time so far in this session
	Ended     bool   `json:"ended"`    // the page-close send
}

// Batch is one POST /api/events body.
type Batch struct {
	SessionID string  `json:"sessionId"`
	Meta      Meta    `json:"meta"`
	Events    []Event `json:"events"`
}

// Limits come from config/game.yaml's telemetry group.
type Limits struct {
	MaxBatch     int
	MaxDataBytes int
	PhoneMaxPx   int
	TabletMaxPx  int
}

// Clean is a batch ready to store.
type Clean struct {
	Session  uuid.UUID
	Locale   string
	Device   string
	Viewport string
	Version  string
	ActiveMs int64
	Ended    bool
	Events   []Event // At is server-trusted (see clock), Data is valid JSON or "{}"
	Dropped  int     // events refused one by one (unknown type, bad id)
}

var (
	ErrSession  = errors.New("sessionId must be a uuid")
	ErrTooMany  = errors.New("too many events in one send")
	idPattern   = regexp.MustCompile(`^[A-Za-z0-9_:.\-]{0,64}$`)
	textPattern = regexp.MustCompile(`^[A-Za-z0-9_.\-+]{0,32}$`)
)

// How far a client's clock is believed: an event stamped more than a day ago or
// a minute ahead (a wrong device clock, a send queued for long) is stamped now.
const (
	clockPast   = 24 * time.Hour
	clockFuture = time.Minute
)

// Check turns a batch into what is stored, or refuses it whole (no session id, too big).
// One bad event is dropped and counted; it does not cost the rest of the batch.
func Check(b Batch, now time.Time, lim Limits) (Clean, error) {
	sid, err := uuid.Parse(b.SessionID)
	if err != nil {
		return Clean{}, ErrSession
	}
	if len(b.Events) > lim.MaxBatch {
		return Clean{}, fmt.Errorf("%w: %d, most %d", ErrTooMany, len(b.Events), lim.MaxBatch)
	}
	c := Clean{
		Session:  sid,
		Locale:   short(b.Meta.Locale),
		Version:  short(b.Meta.Version),
		Device:   Device(b.Meta.ViewportW, b.Meta.ViewportH, lim),
		ActiveMs: max(b.Meta.ActiveMs, 0),
		Ended:    b.Meta.Ended,
	}
	if b.Meta.ViewportW > 0 && b.Meta.ViewportH > 0 && b.Meta.ViewportW < 100000 && b.Meta.ViewportH < 100000 {
		c.Viewport = fmt.Sprintf("%dx%d", b.Meta.ViewportW, b.Meta.ViewportH)
	}
	for _, e := range b.Events {
		if !Types[e.Type] || !idPattern.MatchString(e.Chapter) || !idPattern.MatchString(e.Scene) || !idPattern.MatchString(e.Puzzle) {
			c.Dropped++
			continue
		}
		e.At = clock(e.At, now)
		if len(e.Data) == 0 || len(e.Data) > lim.MaxDataBytes || !isObject(e.Data) {
			e.Data = json.RawMessage(`{}`)
		}
		c.Events = append(c.Events, e)
	}
	return c, nil
}

// Device names a screen by its shorter side: phone, tablet or desktop ("" if unknown).
func Device(w, h int, lim Limits) string {
	if w <= 0 || h <= 0 {
		return ""
	}
	side := min(w, h)
	switch {
	case side < lim.PhoneMaxPx:
		return "phone"
	case side < lim.TabletMaxPx:
		return "tablet"
	}
	return "desktop"
}

func clock(at int64, now time.Time) int64 {
	t := time.UnixMilli(at)
	if at <= 0 || t.Before(now.Add(-clockPast)) || t.After(now.Add(clockFuture)) {
		return now.UnixMilli()
	}
	return at
}

func short(s string) string {
	if textPattern.MatchString(s) {
		return s
	}
	return ""
}

func isObject(raw json.RawMessage) bool {
	var m map[string]any
	return json.Unmarshal(raw, &m) == nil
}

// Limiter counts each player's events per minute (one server instance; a fixed window
// is enough to stop a runaway client, not a precise quota).
type Limiter struct {
	mu     sync.Mutex
	window time.Time
	counts map[uuid.UUID]int
}

func NewLimiter() *Limiter { return &Limiter{counts: map[uuid.UUID]int{}} }

// Allow adds n events for a player and says whether they fit under perMinute.
// Refused events don't count against the player.
func (l *Limiter) Allow(player uuid.UUID, n, perMinute int, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if w := now.Truncate(time.Minute); !w.Equal(l.window) {
		l.window = w
		clear(l.counts)
	}
	if l.counts[player]+n > perMinute {
		return false
	}
	l.counts[player] += n
	return true
}
