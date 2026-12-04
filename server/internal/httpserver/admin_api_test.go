package httpserver

// The admin API through the real router and a real Postgres (skipped without
// HN_TEST_DATABASE_URL): who may call what, settings edits and their rules, changes to
// a player and their audit lines, admin accounts, logs and the realtime stream.

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/hinhnhan/server/internal/adminauth"
	"github.com/hinhnhan/server/internal/logring"
)

const viewerPW = "viewer password 12"

// signedIn makes the rig's admin and a viewer, writes a two-chapter game.json, and
// returns both tokens.
func signedIn(t *testing.T, a *adminRig) (admin, viewer string) {
	t.Helper()
	game := `{"chapters":[{"id":"c1","order":1,"titleKey":"ch.c1.title","playable":true},{"id":"c2","order":2,"titleKey":"ch.c2.title","playable":true}]}`
	if err := os.WriteFile(filepath.Join(a.s.cfg.ContentDir, "game.json"), []byte(game), 0o644); err != nil {
		t.Fatal(err)
	}
	hash, _ := adminauth.Hash(viewerPW, 10)
	if _, err := a.st.CreateAdmin(context.Background(), "watcher", hash, adminauth.RoleViewer); err != nil {
		t.Fatal(err)
	}
	_, admin = a.login("thinh", adminPW)
	_, viewer = a.login("watcher", viewerPW)
	if admin == "" || viewer == "" {
		t.Fatal("sign-in failed")
	}
	return admin, viewer
}

func TestEveryAdminRouteNeedsSignInAndTheRightRole(t *testing.T) {
	a := newAdminRig(t, nil)
	admin, viewer := signedIn(t, a)
	pid := uuid.New()
	if err := a.st.EnsurePlayer(context.Background(), pid, "vi"); err != nil {
		t.Fatal(err)
	}
	p := "/api/admin/players/" + pid.String()
	routes := []struct {
		method, path, body string
		viewerMay          bool
	}{
		{"GET", "/api/admin/overview", "", true},
		{"GET", "/api/admin/series", "", true},
		{"GET", "/api/admin/funnel", "", true},
		{"GET", "/api/admin/funnel/c1", "", true},
		{"GET", "/api/admin/puzzles", "", true},
		{"GET", "/api/admin/errors", "", true},
		{"GET", "/api/admin/players", "", true},
		{"GET", p, "", true},
		{"GET", "/api/admin/sessions", "", true},
		{"GET", "/api/admin/sessions/" + uuid.NewString() + "/events", "", true},
		{"GET", "/api/admin/saves", "", true},
		{"GET", "/api/admin/config", "", true},
		{"GET", "/api/admin/logs", "", true},
		{"GET", "/api/admin/audit", "", false},
		{"GET", "/api/admin/admins", "", false},
		{"PUT", "/api/admin/config/hints.cap", `{"value":7}`, false},
		{"DELETE", "/api/admin/config/hints.cap", "", false},
		{"POST", p + "/chapters/c2", "", false},
		{"POST", p + "/reset", "", false},
		{"DELETE", p + "/saves/0", "", false},
		{"POST", "/api/admin/admins", `{"username":"newbie","password":"a long new password 1","role":"viewer"}`, false},
		{"PATCH", "/api/admin/admins/2", `{"disabled":false}`, false}, // 2 = watcher; 1 is the admin, who may not change themself
	}
	for _, r := range routes {
		name := r.method + " " + r.path
		if rec := a.do(r.method, r.path, r.body, "", true); rec.Code != http.StatusUnauthorized {
			t.Errorf("%s signed out: %d, want 401", name, rec.Code)
		}
		if r.method != http.MethodGet {
			if rec := a.do(r.method, r.path, r.body, admin, false); rec.Code != http.StatusForbidden {
				t.Errorf("%s without %s: %d, want 403", name, adminHeader, rec.Code)
			}
		}
		rec := a.do(r.method, r.path, r.body, viewer, true)
		if denied := rec.Code == http.StatusForbidden; denied == r.viewerMay {
			t.Errorf("%s as viewer: %d (viewer may: %v)", name, rec.Code, r.viewerMay)
		}
		if rec := a.do(r.method, r.path, r.body, admin, true); rec.Code == http.StatusUnauthorized || rec.Code == http.StatusForbidden || rec.Code >= 500 {
			t.Errorf("%s as admin: %d %s", name, rec.Code, rec.Body)
		}
	}
}

func TestSettingsEditsAreCheckedAppliedAndAudited(t *testing.T) {
	a := newAdminRig(t, nil)
	admin, _ := signedIn(t, a)
	put := func(key, body string) *httptest.ResponseRecorder {
		return a.do(http.MethodPut, "/api/admin/config/"+key, body, admin, true)
	}
	for _, c := range []struct{ key, body, why string }{
		{"hints.cap", `{"value":"six"}`, "not a number"},
		{"hints.cap", `{"value":99}`, "above the YAML max"},
		{"hints.cap", `{"value":6.5}`, "not whole"},
		{"hints.incenseStart", `{"value":7}`, "breaks incenseStart <= cap (cap is 6)"},
		{"hints.cap", `{}`, "no value"},
	} {
		if rec := put(c.key, c.body); rec.Code != http.StatusBadRequest {
			t.Errorf("%s %s (%s): %d %s", c.key, c.body, c.why, rec.Code, rec.Body)
		}
	}
	if rec := put("hints.nope", `{"value":1}`); rec.Code != http.StatusNotFound {
		t.Errorf("unknown key: %d", rec.Code)
	}
	if rec := put("hints.cap", `{"value":8}`); rec.Code != http.StatusOK {
		t.Fatalf("cap 8: %d %s", rec.Code, rec.Body)
	}
	if got := a.s.live.Current().Int("hints.cap"); got != 8 {
		t.Fatalf("live cap = %d right after the change, want 8", got)
	}
	cfg := httptest.NewRecorder()
	a.s.handleConfig(cfg, httptest.NewRequest(http.MethodGet, "/api/config", nil))
	if !strings.Contains(cfg.Body.String(), `"cap":8`) {
		t.Errorf("the game is not sent the new cap: %s", cfg.Body)
	}
	if rec := put("hints.incenseStart", `{"value":7}`); rec.Code != http.StatusOK {
		t.Fatalf("incenseStart 7 under cap 8: %d %s", rec.Code, rec.Body)
	}
	if rec := a.do(http.MethodDelete, "/api/admin/config/hints.cap", "", admin, true); rec.Code != http.StatusConflict {
		t.Errorf("resetting cap to 6 under incenseStart 7: %d, want 409", rec.Code)
	}
	rec := a.do(http.MethodGet, "/api/admin/config", "", admin, false)
	var page struct {
		Groups []groupView `json:"groups"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, g := range page.Groups {
		for _, st := range g.Settings {
			if st.Full == "hints.cap" {
				found = true
				if st.Value != 8.0 || st.Override == nil || st.Override.UpdatedBy != "thinh" || st.Default != 6.0 {
					t.Errorf("hints.cap view = %+v", st)
				}
			}
		}
	}
	if !found {
		t.Fatal("hints.cap missing from the settings page")
	}
	for _, k := range []string{"hints.incenseStart", "hints.cap"} {
		if rec := a.do(http.MethodDelete, "/api/admin/config/"+k, "", admin, true); rec.Code != http.StatusOK {
			t.Fatalf("reset %s: %d %s", k, rec.Code, rec.Body)
		}
	}
	if got := a.s.live.Current().Int("hints.cap"); got != 6 {
		t.Errorf("cap after reset = %d, want the default 6", got)
	}
	got := strings.Join(a.auditActions(), " ")
	if !strings.HasSuffix(got, "config_set config_set config_reset config_reset") {
		t.Errorf("audit = %q", got)
	}
	log, _ := a.st.AuditLog(context.Background(), 1, 0)
	nospace := func(b []byte) string { return strings.ReplaceAll(string(b), " ", "") }
	if log[0].Target != "hints.cap" || nospace(log[0].Before) != `{"value":8}` || nospace(log[0].After) != `{"value":6}` {
		t.Errorf("last audit line = %+v %s %s", log[0], log[0].Before, log[0].After)
	}
}

func TestChangesToAPlayerAreCheckedAndAudited(t *testing.T) {
	a := newAdminRig(t, nil)
	admin, _ := signedIn(t, a)
	ctx := context.Background()
	pid := uuid.New()
	if err := a.st.EnsurePlayer(ctx, pid, "vi"); err != nil {
		t.Fatal(err)
	}
	if err := a.st.PutSave(ctx, pid, 2, "Hall", "c1", json.RawMessage(`{"scene":"hall"}`)); err != nil {
		t.Fatal(err)
	}
	p := "/api/admin/players/" + pid.String()
	if rec := a.do(http.MethodPost, p+"/chapters/c2", "", admin, true); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "c2") {
		t.Fatalf("unlock c2: %d %s", rec.Code, rec.Body)
	}
	if rec := a.do(http.MethodPost, p+"/chapters/c99", "", admin, true); rec.Code != http.StatusBadRequest {
		t.Errorf("unlock a chapter game.json lacks: %d", rec.Code)
	}
	if rec := a.do(http.MethodPost, "/api/admin/players/"+uuid.NewString()+"/chapters/c2", "", admin, true); rec.Code != http.StatusNotFound {
		t.Errorf("unknown player: %d", rec.Code)
	}
	if rec := a.do(http.MethodPost, "/api/admin/players/not-a-uuid/reset", "", admin, true); rec.Code != http.StatusBadRequest {
		t.Errorf("bad id: %d", rec.Code)
	}
	if rec := a.do(http.MethodGet, p+"/saves/2", "", admin, false); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "hall") {
		t.Errorf("read save: %d %s", rec.Code, rec.Body)
	}
	if rec := a.do(http.MethodDelete, p+"/saves/2", "", admin, true); rec.Code != http.StatusNoContent {
		t.Fatalf("delete save: %d %s", rec.Code, rec.Body)
	}
	log, _ := a.st.AuditLog(ctx, 1, 0)
	if log[0].Action != "save_delete" || !strings.Contains(string(log[0].Before), `"scene": "hall"`) && !strings.Contains(string(log[0].Before), `"scene":"hall"`) {
		t.Errorf("the audit line must hold the deleted save so it can be put back: %+v %s", log[0], log[0].Before)
	}
	if rec := a.do(http.MethodDelete, p+"/saves/2", "", admin, true); rec.Code != http.StatusNotFound {
		t.Errorf("delete an empty slot: %d", rec.Code)
	}
	if rec := a.do(http.MethodPost, p+"/reset", "", admin, true); rec.Code != http.StatusNoContent {
		t.Fatalf("reset: %d", rec.Code)
	}
	if got := strings.Join(a.auditActions(), " "); !strings.HasSuffix(got, "chapter_unlock save_delete progress_reset") {
		t.Errorf("audit = %q", got)
	}
	rec := a.do(http.MethodGet, p, "", admin, false)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"progress":{}`) {
		t.Errorf("player after reset: %d %s", rec.Code, rec.Body)
	}
}

func TestReportParametersAreChecked(t *testing.T) {
	a := newAdminRig(t, nil)
	admin, _ := signedIn(t, a)
	for _, path := range []string{
		"/api/admin/overview?from=2026-02-01&to=2026-01-01",
		"/api/admin/overview?tz=Mars/Base",
		"/api/admin/overview?tz=Local",
		"/api/admin/overview?from=yesterday",
		"/api/admin/overview?from=2020-01-01&to=2026-01-01", // over dashboard.maxRangeDays
		"/api/admin/series?from=2025-01-01&to=2025-12-31&bucket=hour",
		"/api/admin/series?bucket=week",
		"/api/admin/players?limit=0",
		"/api/admin/players?limit=201",
		"/api/admin/players?offset=-1",
		"/api/admin/players?q=zz",
		"/api/admin/puzzles?chapter=c1%27%3Bdrop",
		"/api/admin/sessions?player=nope",
		"/api/admin/logs?level=loud",
	} {
		if rec := a.do(http.MethodGet, path, "", admin, false); rec.Code != http.StatusBadRequest {
			t.Errorf("%s: %d, want 400", path, rec.Code)
		}
	}
	rec := a.do(http.MethodGet, "/api/admin/series?from=2026-01-10&to=2026-01-11&tz=Asia/Ho_Chi_Minh", "", admin, false)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"bucket":"hour"`) || !strings.Contains(rec.Body.String(), `"t":"2026-01-10T00:00"`) {
		t.Errorf("two days in Vietnam: %d %s", rec.Code, rec.Body)
	}
}

func TestAdminAccountsCanBeAddedChangedAndDisabledButNotOneself(t *testing.T) {
	a := newAdminRig(t, nil)
	admin, _ := signedIn(t, a)
	post := func(body string) int {
		return a.do(http.MethodPost, "/api/admin/admins", body, admin, true).Code
	}
	for body, want := range map[string]int{
		`{"username":"Lan!","password":"a long new password 1","role":"viewer"}`:    http.StatusBadRequest,
		`{"username":"lan","password":"short","role":"viewer"}`:                     http.StatusBadRequest,
		`{"username":"lan","password":"a long new password 1","role":"boss"}`:       http.StatusBadRequest,
		`{"username":"watcher","password":"a long new password 1","role":"viewer"}`: http.StatusConflict,
	} {
		if got := post(body); got != want {
			t.Errorf("%s: %d, want %d", body, got, want)
		}
	}
	rec := a.do(http.MethodPost, "/api/admin/admins", `{"username":"lan","password":"a long new password 1","role":"viewer"}`, admin, true)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", rec.Code, rec.Body)
	}
	var lan struct{ ID int64 }
	_ = json.Unmarshal(rec.Body.Bytes(), &lan)
	me, _ := a.st.AdminByName(context.Background(), "thinh")
	self := "/api/admin/admins/" + itoa(me.ID)
	for _, body := range []string{`{"role":"viewer"}`, `{"disabled":true}`, `{"password":"another long one 22"}`} {
		if rec := a.do(http.MethodPatch, self, body, admin, true); rec.Code != http.StatusForbidden {
			t.Errorf("changing myself %s: %d, want 403", body, rec.Code)
		}
	}
	other := "/api/admin/admins/" + itoa(lan.ID)
	if rec := a.do(http.MethodPatch, other, `{"role":"admin","password":"reset by thinh 123"}`, admin, true); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"role":"admin"`) {
		t.Fatalf("promote and reset lan: %d %s", rec.Code, rec.Body)
	}
	if code, _ := a.login("lan", "reset by thinh 123"); code != http.StatusOK {
		t.Errorf("lan with the reset password: %d", code)
	}
	if rec := a.do(http.MethodPatch, other, `{"disabled":true}`, admin, true); rec.Code != http.StatusOK {
		t.Fatalf("disable lan: %d", rec.Code)
	}
	if code, _ := a.login("lan", "reset by thinh 123"); code != http.StatusUnauthorized {
		t.Errorf("disabled lan signing in: %d", code)
	}
	if rec := a.do(http.MethodPatch, "/api/admin/admins/9999", `{"disabled":true}`, admin, true); rec.Code != http.StatusNotFound {
		t.Errorf("unknown account: %d", rec.Code)
	}
	all, _ := a.st.AuditLog(context.Background(), 100, 0)
	for _, e := range all {
		for _, b := range [][]byte{e.Before, e.After} {
			if strings.Contains(string(b), "reset by thinh") || strings.Contains(string(b), "a long new password") {
				t.Fatalf("a password is in the audit log: %+v", e)
			}
		}
	}
}

func itoa(n int64) string { b, _ := json.Marshal(n); return string(b) }

// readEvent reads one server-sent event: its name and data.
func readEvent(t *testing.T, r *bufio.Reader) (string, string) {
	t.Helper()
	var name, data string
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			t.Fatalf("stream ended: %v", err)
		}
		line = strings.TrimRight(line, "\n")
		switch {
		case line == "":
			return name, data
		case strings.HasPrefix(line, "event: "):
			name = line[len("event: "):]
		case strings.HasPrefix(line, "data: "):
			data = line[len("data: "):]
		}
	}
}

func TestLogsPageAndRealtimeStream(t *testing.T) {
	a := newAdminRig(t, nil)
	admin, viewer := signedIn(t, a)
	ctx := context.Background()
	for k, v := range map[string]string{"dashboard.liveTickMs": "1000", "dashboard.liveMaxClients": "1"} {
		if err := a.st.SetConfigOverride(ctx, k, json.RawMessage(v), "test"); err != nil {
			t.Fatal(err)
		}
	}
	a.s.live.Refresh(ctx)
	ring := logring.New(50)
	ring.Add(logring.Line{Level: "INFO", Msg: "req", Attrs: map[string]string{"path": "/api/saves"}})
	ring.Add(logring.Line{Level: "WARN", Msg: "slow"})
	a.s.WithLogs(ring)

	rec := a.do(http.MethodGet, "/api/admin/logs?level=warn", "", viewer, false)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"msg":"slow"`) || strings.Contains(rec.Body.String(), `"msg":"req"`) {
		t.Fatalf("logs warn+: %d %s", rec.Code, rec.Body)
	}

	// A play event, so the first tick has one to show.
	pid, sid := uuid.New(), uuid.New()
	_ = a.st.EnsurePlayer(ctx, pid, "vi")
	if _, err := a.st.DB.Exec(`INSERT INTO play_sessions (id, player_id) VALUES ($1, $2)`, sid, pid); err != nil {
		t.Fatal(err)
	}
	if _, err := a.st.DB.Exec(`INSERT INTO events (session_id, player_id, at, type, chapter) VALUES ($1, $2, now(), 'chapter_start', 'c1')`, sid, pid); err != nil {
		t.Fatal(err)
	}

	srv := httptest.NewServer(a.h)
	defer srv.Close()
	open := func(token string) *http.Response {
		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL+"/api/admin/live", nil)
		req.AddCookie(&http.Cookie{Name: adminCookie, Value: token})
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		return res
	}
	res := open(viewer)
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "text/event-stream" {
		t.Fatalf("stream: %d %q", res.StatusCode, res.Header.Get("Content-Type"))
	}
	br := bufio.NewReader(res.Body)
	name, data := readEvent(t, br)
	var tick liveTick
	if err := json.Unmarshal([]byte(data), &tick); name != "tick" || err != nil {
		t.Fatalf("first event %q %v: %s", name, err, data)
	}
	if tick.Now.Sessions != 1 || len(tick.Events) != 1 || tick.Events[0].Type != "chapter_start" || len(tick.Logs) == 0 {
		t.Fatalf("first tick = %+v", tick)
	}

	if second := open(admin); second.StatusCode != http.StatusServiceUnavailable {
		t.Errorf("a second stream over dashboard.liveMaxClients=1: %d, want 503", second.StatusCode)
		second.Body.Close()
	}

	// New events reach the open stream on the next tick, and only the new ones.
	if _, err := a.st.DB.Exec(`INSERT INTO events (session_id, player_id, at, type, chapter, puzzle) VALUES ($1, $2, now(), 'puzzle_solve', 'c1', 'p_a')`, sid, pid); err != nil {
		t.Fatal(err)
	}
	if name, data = readEvent(t, br); name != "tick" {
		t.Fatalf("second event %q", name)
	}
	tick = liveTick{}
	_ = json.Unmarshal([]byte(data), &tick)
	if len(tick.Events) != 1 || tick.Events[0].Puzzle != "p_a" {
		t.Fatalf("second tick events = %+v", tick.Events)
	}

	// Signing out ends the stream at the next tick.
	if rec := a.do(http.MethodPost, "/api/admin/logout", "", viewer, true); rec.Code != http.StatusNoContent {
		t.Fatalf("logout: %d", rec.Code)
	}
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if name, _ = readEvent(t, br); name == "signedout" {
			return
		}
	}
	t.Fatal("the stream did not end after sign-out")
}
