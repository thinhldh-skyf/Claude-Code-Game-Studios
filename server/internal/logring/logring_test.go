package logring

import (
	"bytes"
	"context"
	"fmt"
	"log/slog"
	"strings"
	"testing"
	"time"
)

func add(r *Ring, n int, level string) {
	for i := 0; i < n; i++ {
		r.Add(Line{At: time.Unix(int64(i), 0), Level: level, Msg: fmt.Sprintf("m%d", i)})
	}
}

func msgs(ls []Line) string {
	out := []string{}
	for _, l := range ls {
		out = append(out, l.Msg)
	}
	return strings.Join(out, " ")
}

func TestTheRingKeepsTheNewestLinesNumberedInOrder(t *testing.T) {
	r := New(3)
	add(r, 5, "INFO")
	if got := msgs(r.Newest(Filter{}, 10)); got != "m4 m3 m2" {
		t.Fatalf("newest = %q", got)
	}
	if got := msgs(r.Since(Filter{After: 3}, 10)); got != "m3 m4" {
		t.Fatalf("since 3 = %q", got)
	}
	if r.Last() != 5 {
		t.Fatalf("last = %d", r.Last())
	}
	// Paging back from line 5 gives the lines before it.
	if got := msgs(r.Newest(Filter{Before: 5}, 10)); got != "m3 m2" {
		t.Fatalf("before 5 = %q", got)
	}
}

func TestSinceSkipsAheadWhenAReaderFallsBehind(t *testing.T) {
	r := New(100)
	add(r, 10, "INFO")
	if got := msgs(r.Since(Filter{}, 2)); got != "m8 m9" {
		t.Fatalf("got %q, want the newest two", got)
	}
}

func TestResizeKeepsTheNewestLines(t *testing.T) {
	r := New(5)
	add(r, 4, "INFO")
	r.Resize(2)
	if got := msgs(r.Newest(Filter{}, 10)); got != "m3 m2" {
		t.Fatalf("after shrink = %q", got)
	}
	r.Resize(4)
	add(r, 1, "INFO")
	if got := msgs(r.Newest(Filter{}, 10)); got != "m0 m3 m2" {
		t.Fatalf("after grow = %q", got)
	}
	if r.Last() != 5 {
		t.Fatalf("numbers must keep counting across a resize: %d", r.Last())
	}
}

func TestFilterByLevelAndText(t *testing.T) {
	r := New(10)
	r.Add(Line{Level: "INFO", Msg: "req", Attrs: map[string]string{"path": "/api/saves"}})
	r.Add(Line{Level: "WARN", Msg: "slow query"})
	r.Add(Line{Level: "ERROR", Msg: "panic", Attrs: map[string]string{"path": "/api/events"}})
	if got := msgs(r.Newest(Filter{MinLevel: slog.LevelWarn}, 10)); got != "panic slow query" {
		t.Fatalf("warn+ = %q", got)
	}
	if got := msgs(r.Newest(Filter{Text: "API/SAVES"}, 10)); got != "req" {
		t.Fatalf("text in an attribute, any case = %q", got)
	}
	if got := msgs(r.Newest(Filter{Text: "path=/api/events"}, 10)); got != "panic" {
		t.Fatalf("key=value = %q", got)
	}
}

func TestTheHandlerRecordsAndPassesEveryLineOn(t *testing.T) {
	r := New(10)
	var out bytes.Buffer
	log := slog.New(r.Handler(slog.NewTextHandler(&out, &slog.HandlerOptions{Level: slog.LevelInfo})))
	log.Debug("hidden") // below the real handler's level: neither kept nor written
	log.With("svc", "api").WithGroup("req").Info("done", "status", 200, slog.Group("db", "ms", 3))
	lines := r.Newest(Filter{}, 10)
	if len(lines) != 1 {
		t.Fatalf("kept %d lines, want 1", len(lines))
	}
	l := lines[0]
	if l.Level != "INFO" || l.Msg != "done" {
		t.Fatalf("line = %+v", l)
	}
	want := map[string]string{"svc": "api", "req.status": "200", "req.db.ms": "3"}
	for k, v := range want {
		if l.Attrs[k] != v {
			t.Errorf("attr %s = %q, want %q (all: %v)", k, l.Attrs[k], v, l.Attrs)
		}
	}
	if !strings.Contains(out.String(), "msg=done") || strings.Contains(out.String(), "hidden") {
		t.Fatalf("stdout = %q", out.String())
	}
	if !log.Handler().Enabled(context.Background(), slog.LevelInfo) {
		t.Fatal("enabled must follow the real handler")
	}
}

func TestParseLevel(t *testing.T) {
	for in, want := range map[string]slog.Level{"": slog.LevelDebug, "INFO": slog.LevelInfo, "warn": slog.LevelWarn, "error": slog.LevelError} {
		if got, err := ParseLevel(in); err != nil || got != want {
			t.Errorf("%q = %v, %v", in, got, err)
		}
	}
	if _, err := ParseLevel("loud"); err == nil {
		t.Error("an unknown level must be refused")
	}
}
