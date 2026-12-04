package httpserver

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
)

const batchSID = "3f0c1a52-8f2e-4d55-9a54-5d0f6c1e2b7a"

func postEvents(s *Server, pid uuid.UUID, body string) int {
	rec := httptest.NewRecorder()
	s.handleEvents(rec, httptest.NewRequest(http.MethodPost, "/api/events", strings.NewReader(body)), pid)
	return rec.Code
}

func batchOf(n int) string {
	ev := make([]string, n)
	for i := range ev {
		ev[i] = `{"type":"scene_enter","scene":"yard"}`
	}
	return `{"sessionId":"` + batchSID + `","meta":{},"events":[` + strings.Join(ev, ",") + `]}`
}

func TestEventsEndpointAnswersEachCase(t *testing.T) {
	pid := uuid.New()
	s := testServer(t, nil) // database down, defaults
	if got := postEvents(s, pid, `{"sessionId":"nope","events":[]}`); got != http.StatusBadRequest {
		t.Errorf("bad session id: %d, want 400", got)
	}
	if got := postEvents(s, pid, `not json`); got != http.StatusBadRequest {
		t.Errorf("not json: %d, want 400", got)
	}
	if got := postEvents(s, pid, batchOf(s.live.Current().Int("telemetry.maxBatch")+1)); got != http.StatusBadRequest {
		t.Errorf("over maxBatch: %d, want 400", got)
	}
	if got := postEvents(s, pid, batchOf(1)); got != http.StatusServiceUnavailable {
		t.Errorf("good batch, database down: %d, want 503", got)
	}
}

func TestEventsEndpointRateLimitsAPlayer(t *testing.T) {
	s := testServer(t, map[string]json.RawMessage{"telemetry.maxEventsPerMinute": json.RawMessage(`10`), "telemetry.maxBatch": json.RawMessage(`10`)})
	pid := uuid.New()
	if got := postEvents(s, pid, batchOf(10)); got != http.StatusServiceUnavailable {
		t.Fatalf("first 10: %d, want past the limit check (503, no database)", got)
	}
	if got := postEvents(s, pid, batchOf(1)); got != http.StatusTooManyRequests {
		t.Fatalf("11th event this minute: %d, want 429", got)
	}
}

func TestEventsEndpointAcceptsAndIgnoresWhenTelemetryIsOff(t *testing.T) {
	s := testServer(t, map[string]json.RawMessage{"telemetry.enabled": json.RawMessage(`false`)})
	if got := postEvents(s, uuid.New(), batchOf(1)); got != http.StatusNoContent {
		t.Fatalf("telemetry off: %d, want 204", got)
	}
}
