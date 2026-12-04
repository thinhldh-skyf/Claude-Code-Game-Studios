package telemetry

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

var lim = Limits{MaxBatch: 3, MaxDataBytes: 64, PhoneMaxPx: 600, TabletMaxPx: 900}

const sid = "3f0c1a52-8f2e-4d55-9a54-5d0f6c1e2b7a"

func TestCheckKeepsGoodEventsAndDropsBadOnes(t *testing.T) {
	now := time.UnixMilli(1_800_000_000_000)
	b := Batch{SessionID: sid, Meta: Meta{Locale: "vi", ViewportW: 844, ViewportH: 390, Version: "0.2.0", ActiveMs: 5000},
		Events: []Event{
			{Type: "puzzle_solve", At: now.UnixMilli() - 1000, Chapter: "c1", Puzzle: "cabinet", Data: json.RawMessage(`{"first":true}`)},
			{Type: "launch_rockets", At: now.UnixMilli()},                  // unknown type
			{Type: "scene_enter", At: now.UnixMilli(), Scene: "a b; drop"}, // bad id
		}}
	c, err := Check(b, now, lim)
	if err != nil {
		t.Fatal(err)
	}
	if len(c.Events) != 1 || c.Dropped != 2 {
		t.Fatalf("kept %d dropped %d, want 1 and 2", len(c.Events), c.Dropped)
	}
	if c.Device != "phone" || c.Viewport != "844x390" || c.Locale != "vi" || c.ActiveMs != 5000 {
		t.Fatalf("meta = %+v", c)
	}
	if string(c.Events[0].Data) != `{"first":true}` || c.Events[0].At != now.UnixMilli()-1000 {
		t.Fatalf("event = %+v", c.Events[0])
	}
}

func TestCheckRefusesABatchWithoutASessionOrTooBig(t *testing.T) {
	now := time.Now()
	if _, err := Check(Batch{SessionID: "not-a-uuid"}, now, lim); !errors.Is(err, ErrSession) {
		t.Fatalf("no session: %v", err)
	}
	four := make([]Event, 4)
	if _, err := Check(Batch{SessionID: sid, Events: four}, now, lim); !errors.Is(err, ErrTooMany) {
		t.Fatalf("4 events with maxBatch 3: %v", err)
	}
}

func TestCheckRestampsAClockItCannotBelieveAndDropsOversizedData(t *testing.T) {
	now := time.UnixMilli(1_800_000_000_000)
	b := Batch{SessionID: sid, Events: []Event{
		{Type: "hint", At: now.Add(-48 * time.Hour).UnixMilli(), Data: json.RawMessage(`{"note":"` + strings.Repeat("x", 100) + `"}`)},
		{Type: "hint", At: now.Add(time.Hour).UnixMilli(), Data: json.RawMessage(`[1,2]`)},
	}}
	c, err := Check(b, now, lim)
	if err != nil {
		t.Fatal(err)
	}
	for i, e := range c.Events {
		if e.At != now.UnixMilli() || string(e.Data) != `{}` {
			t.Errorf("event %d = at %d data %s, want now and {}", i, e.At, e.Data)
		}
	}
}

func TestDeviceGoesByTheShorterSide(t *testing.T) {
	for _, c := range []struct {
		w, h int
		want string
	}{{844, 390, "phone"}, {390, 844, "phone"}, {1180, 820, "tablet"}, {1920, 1080, "desktop"}, {0, 0, ""}} {
		if got := Device(c.w, c.h, lim); got != c.want {
			t.Errorf("%dx%d = %q, want %q", c.w, c.h, got, c.want)
		}
	}
}

func TestLimiterRefusesPastThePerMinuteCountUntilTheNextMinute(t *testing.T) {
	l := NewLimiter()
	p, other := uuid.New(), uuid.New()
	t0 := time.Date(2026, 12, 4, 10, 0, 5, 0, time.UTC)
	if !l.Allow(p, 8, 10, t0) || l.Allow(p, 3, 10, t0.Add(time.Second)) {
		t.Fatal("8 then 3 more of 10 per minute: want yes then no")
	}
	if !l.Allow(p, 2, 10, t0.Add(2*time.Second)) {
		t.Fatal("a refused send must not count: 8+2 fits")
	}
	if !l.Allow(other, 10, 10, t0) {
		t.Fatal("another player has their own count")
	}
	if !l.Allow(p, 10, 10, t0.Add(time.Minute)) {
		t.Fatal("the next minute starts afresh")
	}
}
