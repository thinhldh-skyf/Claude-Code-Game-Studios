package httpserver

// The admin's Logs page (the server's recent log lines, kept in memory) and Realtime
// page: a Server-Sent Events stream that sends, every dashboard.liveTickMs, the live
// counters, the play events stored since the last tick and the new log lines.

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/hinhnhan/server/internal/logring"
	"github.com/hinhnhan/server/internal/store"
)

// WithLogs gives the server the log ring the Logs and Realtime pages read. Without
// one they show no lines.
func (s *Server) WithLogs(r *logring.Ring) *Server {
	s.logs = r
	return s
}

// logFilter reads ?level (debug | info | warn | error) and ?q (text to look for).
func logFilter(r *http.Request) (logring.Filter, error) {
	lvl, err := logring.ParseLevel(r.URL.Query().Get("level"))
	if err != nil {
		return logring.Filter{}, err
	}
	q := r.URL.Query().Get("q")
	if len(q) > 200 {
		return logring.Filter{}, errors.New("q is longer than 200 characters")
	}
	return logring.Filter{MinLevel: lvl, Text: q}, nil
}

// handleAdminLogs pages the kept log lines, newest first: ?level, ?q, ?limit, ?before
// (a line number, for the next page).
func (s *Server) handleAdminLogs(w http.ResponseWriter, r *http.Request, _ adminCtx) {
	f, err := logFilter(r)
	if err != nil {
		bad(w, err)
		return
	}
	limit, _, err := s.pageParams(r)
	if err != nil {
		bad(w, err)
		return
	}
	if raw := r.URL.Query().Get("before"); raw != "" {
		if f.Before, err = strconv.ParseUint(raw, 10, 64); err != nil {
			bad(w, errors.New("before must be a line number"))
			return
		}
	}
	lines := []logring.Line{}
	if s.logs != nil {
		lines = s.logs.Newest(f, limit)
	}
	writeJSON(w, http.StatusOK, map[string]any{"lines": lines, "kept": s.live.Current().Int("dashboard.logBufferLines")})
}

// liveTick is one message of the realtime stream.
type liveTick struct {
	At     time.Time      `json:"at"`
	Now    store.LiveNow  `json:"now"`
	Events []store.Event  `json:"events"`
	Logs   []logring.Line `json:"logs"`
	Error  string         `json:"error,omitempty"` // the database query failed this tick
	Window int            `json:"liveWindowSec"`
}

// handleAdminLive streams ticks until the page closes, the admin's session ends or
// the account is disabled (then a final "signedout" event). ?level and ?q filter the
// log lines. At most dashboard.liveMaxClients streams are open at once.
func (s *Server) handleAdminLive(w http.ResponseWriter, r *http.Request, _ adminCtx) {
	f, err := logFilter(r)
	if err != nil {
		bad(w, err)
		return
	}
	if n := s.liveClients.Add(1); n > int64(s.live.Current().Int("dashboard.liveMaxClients")) {
		s.liveClients.Add(-1)
		writeErr(w, http.StatusServiceUnavailable, "too_many", "too many realtime pages are open (dashboard.liveMaxClients)")
		return
	}
	defer s.liveClients.Add(-1)

	rc := http.NewResponseController(w)
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no") // nginx: don't hold the stream back
	w.WriteHeader(http.StatusOK)

	send := func(event string, v any) bool {
		b, _ := json.Marshal(v)
		if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, b); err != nil {
			return false
		}
		return rc.Flush() == nil
	}

	token := ""
	if c, err := r.Cookie(adminCookie); err == nil {
		token = c.Value
	}
	ctx := r.Context()
	var lastEvent int64
	var lastLog uint64
	first := true
	for {
		v := s.live.Current()
		window := v.Int("dashboard.liveWindowSec")
		perTick := v.Int("dashboard.liveEventsPerTick")

		// The session or the account may have ended since the stream opened.
		if first {
			first = false
		} else if !s.adminStillValid(r, token) {
			send("signedout", map[string]string{"message": "session ended; sign in again"})
			return
		}

		t := liveTick{At: time.Now(), Events: []store.Event{}, Logs: []logring.Line{}, Window: window}
		var qerr error
		t.Now, qerr = s.store.Live(ctx, time.Duration(window)*time.Second)
		if qerr == nil {
			if lastEvent == 0 {
				t.Events, qerr = s.store.RecentEvents(ctx, perTick)
			} else {
				t.Events, qerr = s.store.EventsAfter(ctx, lastEvent, perTick)
			}
		}
		if qerr != nil {
			if ctx.Err() != nil {
				return
			}
			slog.Warn("admin realtime query failed", "err", qerr)
			t.Error = "database query failed"
		}
		if n := len(t.Events); n > 0 {
			lastEvent = t.Events[n-1].ID
		} else if lastEvent == 0 && qerr == nil {
			lastEvent = -1 // no events yet: from now on, ask for everything after 0
		}
		if s.logs != nil {
			lf := f
			lf.After = lastLog
			t.Logs = s.logs.Since(lf, perTick)
			lastLog = s.logs.Last()
		}
		if !send("tick", t) {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Duration(v.Int("dashboard.liveTickMs")) * time.Millisecond):
		}
	}
}

// adminStillValid re-checks a stream's admin: the session is still in the cache and
// the account still exists and is enabled.
func (s *Server) adminStillValid(r *http.Request, token string) bool {
	if token == "" {
		return false
	}
	v, err := s.cache.Get(r.Context(), admKey(token))
	if err != nil {
		return false
	}
	id, err := strconv.ParseInt(v, 10, 64)
	if err != nil {
		return false
	}
	a, err := s.store.AdminByID(r.Context(), id)
	return err == nil && !a.Disabled
}
