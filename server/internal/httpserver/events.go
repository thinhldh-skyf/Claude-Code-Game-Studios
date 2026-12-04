package httpserver

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"time"

	"github.com/google/uuid"

	"github.com/hinhnhan/server/internal/store"
	"github.com/hinhnhan/server/internal/telemetry"
)

// telemetryLimits reads the telemetry group of the live config.
func (s *Server) telemetryLimits() telemetry.Limits {
	v := s.live.Current()
	return telemetry.Limits{
		MaxBatch:     v.Int("telemetry.maxBatch"),
		MaxDataBytes: v.Int("telemetry.maxDataBytes"),
		PhoneMaxPx:   v.Int("telemetry.phoneMaxPx"),
		TabletMaxPx:  v.Int("telemetry.tabletMaxPx"),
	}
}

// handleEvents stores a send of play data (see internal/telemetry for the rules).
// 204: stored, or telemetry is off (the game is told nothing it must act on).
// 400: not a batch. 403: someone else's session. 429: over the per-minute limit.
// 503: no database; the game drops the batch rather than retrying.
func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request, pid uuid.UUID) {
	v := s.live.Current()
	if on, _ := v["telemetry.enabled"].(bool); !on {
		_, _ = io.Copy(io.Discard, io.LimitReader(r.Body, s.maxBody()))
		w.WriteHeader(http.StatusNoContent)
		return
	}
	var b telemetry.Batch
	if err := json.NewDecoder(io.LimitReader(r.Body, s.maxBody())).Decode(&b); err != nil {
		writeErr(w, http.StatusBadRequest, "bad_json", "expected {sessionId, meta, events}")
		return
	}
	now := time.Now()
	c, err := telemetry.Check(b, now, s.telemetryLimits())
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad_batch", err.Error())
		return
	}
	if !s.limit.Allow(pid, len(c.Events), v.Int("telemetry.maxEventsPerMinute"), now) {
		writeErr(w, http.StatusTooManyRequests, "rate_limited", "too many events this minute")
		return
	}
	if !s.dbCheck(w) {
		return
	}
	if err := s.store.RecordBatch(r.Context(), pid, c); err != nil {
		if errors.Is(err, store.ErrNotYourSession) {
			writeErr(w, http.StatusForbidden, "not_your_session", "that session belongs to another player")
			return
		}
		slog.Error("events", "err", err)
		writeErr(w, http.StatusInternalServerError, "db_error", "could not store events")
		return
	}
	if c.Dropped > 0 {
		slog.Warn("events dropped", "player", pid, "dropped", c.Dropped)
	}
	w.WriteHeader(http.StatusNoContent)
}
