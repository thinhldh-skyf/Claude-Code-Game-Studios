package store

// Tests against a real Postgres. They run only when HN_TEST_DATABASE_URL is set (CI sets
// it to its Postgres service); each test gets its own schema, dropped afterwards, so a
// developer's own database can be used safely.

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/hinhnhan/server/internal/telemetry"
)

func testStore(t *testing.T) *Store {
	t.Helper()
	dsn := os.Getenv("HN_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("HN_TEST_DATABASE_URL not set")
	}
	admin, err := sql.Open("postgres", dsn)
	if err != nil {
		t.Fatal(err)
	}
	schema := fmt.Sprintf("hn_test_%d", time.Now().UnixNano())
	if _, err := admin.Exec(`CREATE SCHEMA ` + schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = admin.Exec(`DROP SCHEMA ` + schema + ` CASCADE`)
		_ = admin.Close()
	})
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	s := Open(context.Background(), u.String(), true)
	if !s.Healthy() {
		t.Fatal("test database unreachable")
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}

func clean(sid uuid.UUID, active int64, ended bool, types ...string) telemetry.Clean {
	c := telemetry.Clean{Session: sid, Locale: "vi", Device: "phone", Viewport: "844x390", Version: "0.2.0", ActiveMs: active, Ended: ended}
	for _, ty := range types {
		c.Events = append(c.Events, telemetry.Event{Type: ty, At: time.Now().UnixMilli(), Chapter: "c1", Data: json.RawMessage(`{"level":1}`)})
	}
	return c
}

func TestMigrationsRunTwiceWithoutError(t *testing.T) {
	s := testStore(t)
	if err := s.migrate(context.Background()); err != nil {
		t.Fatal(err)
	}
}

func TestRecordBatchCreatesTheSessionAndAddsEvents(t *testing.T) {
	s := testStore(t)
	ctx := context.Background()
	pid, sid := uuid.New(), uuid.New()
	if err := s.RecordBatch(ctx, pid, clean(sid, 5000, false, "session_start", "scene_enter")); err != nil {
		t.Fatal(err)
	}
	if err := s.RecordBatch(ctx, pid, clean(sid, 9000, true, "hint")); err != nil {
		t.Fatal(err)
	}
	var n int
	var active int64
	var ended sql.NullTime
	var device string
	if err := s.DB.QueryRow(`SELECT count(*) FROM events WHERE session_id=$1`, sid).Scan(&n); err != nil || n != 3 {
		t.Fatalf("events = %d (%v), want 3", n, err)
	}
	if err := s.DB.QueryRow(`SELECT active_ms, ended_at, device FROM play_sessions WHERE id=$1`, sid).Scan(&active, &ended, &device); err != nil {
		t.Fatal(err)
	}
	// A brand-new session is credited at most a minute; the second send asks for
	// 9 s, which fits in the time since it started plus a minute of drift.
	if active != 9000 || !ended.Valid || device != "phone" {
		t.Fatalf("session = active %d ended %v device %q", active, ended, device)
	}
}

func TestPlayTimeNeverGoesBackAndCannotOutrunTheClock(t *testing.T) {
	s := testStore(t)
	ctx := context.Background()
	pid, sid := uuid.New(), uuid.New()
	_ = s.RecordBatch(ctx, pid, clean(sid, 30000, false))
	_ = s.RecordBatch(ctx, pid, clean(sid, 10000, false))        // an older heartbeat arriving late
	_ = s.RecordBatch(ctx, pid, clean(sid, 10*3600*1000, false)) // claims 10 hours a second in
	var active int64
	_ = s.DB.QueryRow(`SELECT active_ms FROM play_sessions WHERE id=$1`, sid).Scan(&active)
	if active < 30000 || active > 70000 {
		t.Fatalf("active_ms = %d, want 30000..70000 (no going back, at most elapsed + 1 min)", active)
	}
}

func TestAnotherPlayersSessionIsRefused(t *testing.T) {
	s := testStore(t)
	ctx := context.Background()
	sid := uuid.New()
	if err := s.RecordBatch(ctx, uuid.New(), clean(sid, 0, false, "session_start")); err != nil {
		t.Fatal(err)
	}
	if err := s.RecordBatch(ctx, uuid.New(), clean(sid, 0, false, "hint")); !errors.Is(err, ErrNotYourSession) {
		t.Fatalf("got %v, want ErrNotYourSession", err)
	}
}

func TestPurgeDeletesOnlyOldPlayData(t *testing.T) {
	s := testStore(t)
	ctx := context.Background()
	pid, oldS, newS := uuid.New(), uuid.New(), uuid.New()
	_ = s.RecordBatch(ctx, pid, clean(oldS, 0, true, "session_start"))
	_ = s.RecordBatch(ctx, pid, clean(newS, 0, false, "session_start"))
	if _, err := s.DB.Exec(`UPDATE play_sessions SET last_seen_at = now() - interval '200 days' WHERE id=$1`, oldS); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(`UPDATE events SET at = now() - interval '200 days' WHERE session_id=$1`, oldS); err != nil {
		t.Fatal(err)
	}
	ev, ss, err := s.PurgeTelemetry(ctx, time.Now().AddDate(0, 0, -180))
	if err != nil || ev != 1 || ss != 1 {
		t.Fatalf("purged events %d sessions %d (%v), want 1 and 1", ev, ss, err)
	}
	var left int
	_ = s.DB.QueryRow(`SELECT count(*) FROM play_sessions`).Scan(&left)
	if left != 1 {
		t.Fatalf("%d sessions left, want 1", left)
	}
}

func TestConfigOverridesReadBack(t *testing.T) {
	s := testStore(t)
	if _, err := s.DB.Exec(`INSERT INTO config_overrides (key, value) VALUES ('hints.cap', '8')`); err != nil {
		t.Fatal(err)
	}
	o, err := s.ConfigOverrides(context.Background())
	if err != nil || string(o["hints.cap"]) != "8" {
		t.Fatalf("overrides = %v (%v)", o, err)
	}
}
