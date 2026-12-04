package httpserver

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/hinhnhan/server/internal/adminauth"
	"github.com/hinhnhan/server/internal/cache"
	"github.com/hinhnhan/server/internal/config"
	"github.com/hinhnhan/server/internal/gameconfig"
	"github.com/hinhnhan/server/internal/store"
	"github.com/hinhnhan/server/internal/telemetry"
)

// testServer runs on the shipped config/game.yaml with the database down, as the
// Playwright server does, plus the given overrides.
func testServer(t *testing.T, overrides map[string]json.RawMessage) *Server {
	t.Helper()
	schema, err := gameconfig.Load("../../../config/game.yaml")
	if err != nil {
		t.Fatal(err)
	}
	live := gameconfig.NewLive(schema, func(context.Context) (map[string]json.RawMessage, error) { return overrides, nil })
	live.Refresh(context.Background())
	return &Server{cfg: config.Config{}, store: &store.Store{}, live: live, limit: telemetry.NewLimiter(), lockout: adminauth.NewLockout(), cache: cache.NewMemory(), mux: http.NewServeMux()}
}

func TestConfigEndpointSendsClientSettingsWithOverrides(t *testing.T) {
	s := testServer(t, map[string]json.RawMessage{"hints.cap": json.RawMessage(`9`)})
	rec := httptest.NewRecorder()
	s.handleConfig(rec, httptest.NewRequest(http.MethodGet, "/api/config", nil))
	if rec.Code != http.StatusOK || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("status %d, cache %q", rec.Code, rec.Header().Get("Cache-Control"))
	}
	var got map[string]map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got["hints"]["cap"] != 9.0 {
		t.Fatalf("hints.cap = %v, want the override 9", got["hints"]["cap"])
	}
	if _, ok := got["saves"]["maxBodyKB"]; ok {
		t.Fatal("server-only saves.maxBodyKB was sent to the game")
	}
	if got["saves"]["slots"] == nil {
		t.Fatal("saves.slots (scope both) is missing")
	}
}

func TestSaveSlotRangeFollowsTheConfiguredSlotCount(t *testing.T) {
	s := testServer(t, map[string]json.RawMessage{"saves.slots": json.RawMessage(`4`)})
	for slot, ok := range map[string]bool{"0": true, "3": true, "4": false, "99": false, "-1": false, "x": false} {
		r := httptest.NewRequest(http.MethodGet, "/api/saves/"+slot, nil)
		r.SetPathValue("slot", slot)
		rec := httptest.NewRecorder()
		if _, got := s.slotParam(rec, r); got != ok {
			t.Errorf("slot %s accepted = %v, want %v", slot, got, ok)
		}
	}
}
