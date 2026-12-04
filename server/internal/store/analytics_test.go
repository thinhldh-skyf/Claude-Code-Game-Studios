package store

// The admin's reports and player changes against a real Postgres (skipped without
// HN_TEST_DATABASE_URL). The seed below is small enough to count by hand; each
// expected number is worked out in the comment next to it.

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
)

var (
	p1 = uuid.MustParse("11111111-0000-4000-8000-000000000001")
	p2 = uuid.MustParse("22222222-0000-4000-8000-000000000002")
	p3 = uuid.MustParse("33333333-0000-4000-8000-000000000003")
	s1 = uuid.MustParse("aaaaaaaa-0000-4000-8000-000000000001")
	s2 = uuid.MustParse("aaaaaaaa-0000-4000-8000-000000000002")
	s3 = uuid.MustParse("aaaaaaaa-0000-4000-8000-000000000003")
	s4 = uuid.MustParse("aaaaaaaa-0000-4000-8000-000000000004")
)

func at(s string) time.Time {
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		panic(err)
	}
	return t
}

// seedPlay: p1 and p2 play in January 2026 (p1 on the 10th UTC afternoon, p2 on the
// 11th UTC night, though p2's account is from the evening of the 10th UTC = the 11th
// in Vietnam); p3 is from December 2025 and is playing right now.
func seedPlay(t *testing.T, s *Store) {
	t.Helper()
	ex := func(q string, args ...any) {
		t.Helper()
		if _, err := s.DB.Exec(q, args...); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	ex(`INSERT INTO players (id, created_at, last_seen_at, locale) VALUES
		($1, '2026-01-10T10:00:00Z', '2026-01-10T10:00:00Z', 'vi'),
		($2, '2026-01-10T20:00:00Z', '2026-01-10T20:00:00Z', 'en'),
		($3, '2025-12-01T00:00:00Z', '2025-12-01T00:00:00Z', 'vi')`, p1, p2, p3)
	ex(`INSERT INTO play_sessions (id, player_id, started_at, last_seen_at, ended_at, active_ms, locale, device, viewport, version) VALUES
		($1, $5, '2026-01-10T10:00:00Z', '2026-01-10T11:00:00Z', '2026-01-10T11:00:00Z', 600000, 'vi', 'desktop', '1280x720', '0.2.0'),
		($2, $6, '2026-01-11T02:00:00Z', '2026-01-11T03:00:00Z', NULL, 300000, 'en', 'phone', '390x844', '0.2.1'),
		($3, $7, '2025-12-01T00:00:00Z', '2025-12-01T01:00:00Z', NULL, 1000, 'vi', 'tablet', '800x1200', '0.1.0'),
		($4, $7, now(), now(), NULL, 0, 'vi', 'desktop', '1920x1080', '0.2.1')`, s1, s2, s3, s4, p1, p2, p3)
	type ev struct {
		sess, player                     uuid.UUID
		at, typ, ch, scene, puzzle, data string
	}
	for _, e := range []ev{
		{s1, p1, "2026-01-10T10:01:00Z", "chapter_start", "c1", "", "", `{}`},
		{s1, p1, "2026-01-10T10:01:00Z", "scene_enter", "c1", "hall", "", `{}`},
		{s1, p1, "2026-01-10T10:02:00Z", "puzzle_open", "c1", "hall", "p_a", `{}`},
		{s1, p1, "2026-01-10T10:03:00Z", "puzzle_wrong", "c1", "hall", "p_a", `{}`},
		{s1, p1, "2026-01-10T10:04:00Z", "hint", "c1", "hall", "p_a", `{"level":1,"free":true}`},
		{s1, p1, "2026-01-10T10:05:00Z", "puzzle_solve", "c1", "hall", "p_a", `{}`}, // 180 s after opening
		{s1, p1, "2026-01-10T10:06:00Z", "error", "c1", "hall", "", `{"message":"boom","where":"x.js:1"}`},
		{s1, p1, "2026-01-10T10:10:00Z", "scene_enter", "c1", "hall", "", `{}`},
		{s1, p1, "2026-01-10T10:30:00Z", "chapter_end", "c1", "", "", `{}`},
		{s2, p2, "2026-01-11T02:01:00Z", "chapter_start", "c1", "", "", `{}`},
		{s2, p2, "2026-01-11T02:01:00Z", "scene_enter", "c1", "hall", "", `{}`},
		{s2, p2, "2026-01-11T02:02:00Z", "puzzle_open", "c1", "hall", "p_a", `{}`},
		{s2, p2, "2026-01-11T02:03:00Z", "error", "c1", "hall", "", `{"message":"boom","where":"x.js:1"}`},
		{s2, p2, "2026-01-11T02:05:00Z", "scene_enter", "c1", "yard", "", `{}`},
		{s2, p2, "2026-01-11T02:06:00Z", "hint", "c1", "yard", "p_a", `{"level":1,"free":false}`},
		{s2, p2, "2026-01-11T02:12:00Z", "puzzle_solve", "c1", "hall", "p_a", `{}`}, // 600 s after opening
		{s3, p3, "2025-12-01T00:10:00Z", "chapter_start", "c1", "", "", `{}`},       // before the range
	} {
		ex(`INSERT INTO events (session_id, player_id, at, type, chapter, scene, puzzle, data) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
			e.sess, e.player, e.at, e.typ, e.ch, e.scene, e.puzzle, e.data)
	}
	ex(`INSERT INTO saves (player_id, slot, label, chapter, data, updated_at) VALUES
		($1, 0, 'Hall', 'c1', '{"scene":"hall"}', '2026-01-10T10:20:00Z'),
		($2, 1, 'Yard', 'c1', '{"scene":"yard"}', '2026-01-11T02:10:00Z'),
		($3, 0, 'Pond', 'c2', '{"scene":"pond"}', '2025-12-01T00:30:00Z')`, p1, p2, p3)
}

var jan = Range{From: at("2026-01-10T00:00:00Z"), To: at("2026-01-12T00:00:00Z")}

func TestOverviewCountsTheRange(t *testing.T) {
	s := testStore(t)
	seedPlay(t, s)
	o, err := s.Overview(context.Background(), jan, 90*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	checks := []struct {
		name      string
		got, want any
	}{
		{"playersTotal", o.PlayersTotal, int64(3)},
		{"playersNew", o.PlayersNew, int64(2)},       // p1, p2
		{"playersActive", o.PlayersActive, int64(2)}, // s1, s2
		{"sessions", o.Sessions, int64(2)},
		{"sessionsEndedOk", o.SessionsEndedOK, int64(1)}, // s1 only
		{"playMsTotal", o.PlayMsTotal, int64(900000)},
		{"playMsMedian", o.PlayMsMedian, 450000.0},
		{"liveSessions", o.LiveSessions, int64(1)}, // s4, now
		{"savesTotal", o.SavesTotal, int64(3)},
		{"chaptersEnded", o.ChaptersEnded, int64(1)},
		{"puzzlesSolved", o.PuzzlesSolved, int64(2)},
		{"hints", o.Hints, int64(2)},
		{"errors", o.Errors, int64(2)},
		{"devices", o.Devices["desktop"] + o.Devices["phone"]*10, int64(11)},
		{"locales", o.Locales["vi"] + o.Locales["en"]*10, int64(11)},
	}
	for _, c := range checks {
		if c.got != c.want {
			t.Errorf("%s = %v, want %v", c.name, c.got, c.want)
		}
	}
}

func TestSeriesBucketsByTheAdminsTimeZone(t *testing.T) {
	s := testStore(t)
	seedPlay(t, s)
	ctx := context.Background()
	utc, err := s.Series(ctx, jan, "day", "UTC")
	if err != nil {
		t.Fatal(err)
	}
	if len(utc) != 2 || utc[0].T != "2026-01-10T00:00" || utc[1].T != "2026-01-11T00:00" {
		t.Fatalf("UTC buckets = %+v", utc)
	}
	if utc[0].NewPlayers != 2 || utc[0].Sessions != 1 || utc[0].PlayMs != 600000 || utc[0].ChaptersEnded != 1 || utc[0].Errors != 1 {
		t.Errorf("10 Jan UTC = %+v", utc[0])
	}
	if utc[1].NewPlayers != 0 || utc[1].Sessions != 1 || utc[1].PuzzlesSolved != 1 || utc[1].Hints != 1 {
		t.Errorf("11 Jan UTC = %+v", utc[1])
	}
	// In Vietnam (UTC+7) the range runs 07:00 on the 10th to 07:00 on the 12th: three
	// days, and p2's account (20:00 UTC on the 10th) is from the 11th.
	vn, err := s.Series(ctx, jan, "day", "Asia/Ho_Chi_Minh")
	if err != nil {
		t.Fatal(err)
	}
	if len(vn) != 3 || vn[2].T != "2026-01-12T00:00" {
		t.Fatalf("Vietnam buckets = %+v", vn)
	}
	if vn[0].NewPlayers != 1 || vn[1].NewPlayers != 1 || vn[2].Sessions != 0 {
		t.Errorf("Vietnam = %+v", vn)
	}
	hours, err := s.Series(ctx, Range{From: at("2026-01-10T09:00:00Z"), To: at("2026-01-10T12:00:00Z")}, "hour", "UTC")
	if err != nil {
		t.Fatal(err)
	}
	if len(hours) != 3 || hours[1].T != "2026-01-10T10:00" || hours[1].Sessions != 1 || hours[0].Sessions != 0 {
		t.Fatalf("hourly = %+v", hours)
	}
}

func TestFunnelScenesPuzzlesAndErrors(t *testing.T) {
	s := testStore(t)
	seedPlay(t, s)
	ctx := context.Background()
	f, err := s.Funnel(ctx, jan)
	if err != nil {
		t.Fatal(err)
	}
	if c1 := f["c1"]; c1.Started != 2 || c1.Finished != 1 || len(f) != 1 {
		t.Errorf("funnel = %+v", f)
	}
	sc, err := s.Scenes(ctx, jan, "c1")
	if err != nil {
		t.Fatal(err)
	}
	if len(sc) != 2 || sc[0] != (SceneReach{"hall", 2, 3}) || sc[1] != (SceneReach{"yard", 1, 1}) {
		t.Errorf("scenes = %+v", sc)
	}
	pz, err := s.Puzzles(ctx, jan, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(pz) != 1 {
		t.Fatalf("puzzles = %+v", pz)
	}
	p := pz[0]
	if p.Puzzle != "p_a" || p.Opened != 2 || p.Solved != 2 || p.Wrong != 1 || p.Hints != 2 || p.FreeHints != 1 ||
		p.MedianSolveSec == nil || *p.MedianSolveSec != 390 { // median of 180 s and 600 s
		t.Errorf("p_a = %+v (median %v)", p, p.MedianSolveSec)
	}
	if other, _ := s.Puzzles(ctx, jan, "c2"); len(other) != 0 {
		t.Errorf("chapter filter: %+v", other)
	}
	errs, err := s.Errors(ctx, jan, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(errs) != 1 || errs[0].Message != "boom" || errs[0].Count != 2 || errs[0].Sessions != 2 || errs[0].Version != "0.2.1" || errs[0].Scene != "hall" {
		t.Errorf("errors = %+v", errs)
	}
}

func TestPlayersSessionsAndSavesTables(t *testing.T) {
	s := testStore(t)
	seedPlay(t, s)
	ctx := context.Background()
	pg, err := s.Players(ctx, "", 2, 0)
	if err != nil {
		t.Fatal(err)
	}
	if pg.Total != 3 || len(pg.Rows) != 2 || pg.Rows[0].ID != p2 || pg.Rows[1].ID != p1 {
		t.Fatalf("players page = %+v", pg)
	}
	if r := pg.Rows[1]; r.Sessions != 1 || r.PlayMs != 600000 || r.Saves != 1 || !r.LastSeen.Equal(at("2026-01-10T11:00:00Z")) {
		t.Errorf("p1 row = %+v (last seen comes from its latest session)", r)
	}
	if pg, _ := s.Players(ctx, "1111", 10, 0); pg.Total != 1 || pg.Rows[0].ID != p1 {
		t.Errorf("id prefix = %+v", pg)
	}
	if pg, _ := s.Players(ctx, "", 2, 2); len(pg.Rows) != 1 || pg.Rows[0].ID != p3 {
		t.Errorf("page 2 = %+v", pg)
	}

	d, err := s.PlayerDetail(ctx, p3, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(d.Recent) != 2 || d.Recent[0].ID != s4 || len(d.SaveSlots) != 1 || d.SaveSlots[0].Chapter != "c2" {
		t.Errorf("p3 detail = %+v", d)
	}
	if _, err := s.PlayerDetail(ctx, uuid.New(), 10); !errors.Is(err, ErrNotFound) {
		t.Errorf("unknown player: %v", err)
	}

	all, err := s.Sessions(ctx, SessionFilter{}, 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if all.Total != 4 || all.Rows[0].ID != s4 {
		t.Errorf("sessions = %+v", all)
	}
	in, err := s.Sessions(ctx, SessionFilter{Range: &jan}, 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if in.Total != 2 || in.Rows[0].ID != s2 || in.Rows[0].Events != 7 || in.Rows[1].Ended == nil {
		t.Errorf("sessions in January = %+v", in)
	}
	if mine, _ := s.Sessions(ctx, SessionFilter{Player: p1, Range: &jan}, 10, 0); mine.Total != 1 || mine.Rows[0].ID != s1 {
		t.Errorf("p1's sessions = %+v", mine)
	}

	sv, err := s.Saves(ctx, uuid.Nil, "c1", 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if sv.Total != 2 || sv.Rows[0].Player != p2 || sv.Rows[0].Bytes == 0 {
		t.Errorf("c1 saves = %+v", sv)
	}
	evs, err := s.SessionEvents(ctx, s1, 3)
	if err != nil {
		t.Fatal(err)
	}
	if len(evs) != 3 || evs[0].Type != "chapter_start" || evs[2].Puzzle != "p_a" || evs[0].Data != nil {
		t.Errorf("s1 events = %+v", evs)
	}
}

func TestRealtimeEventsAndCounters(t *testing.T) {
	s := testStore(t)
	seedPlay(t, s)
	ctx := context.Background()
	recent, err := s.RecentEvents(ctx, 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(recent) != 2 || recent[0].ID >= recent[1].ID {
		t.Fatalf("recent = %+v (want the newest two, oldest first)", recent)
	}
	if after, _ := s.EventsAfter(ctx, recent[0].ID, 10); len(after) != 1 || after[0].ID != recent[1].ID {
		t.Errorf("after = %+v", after)
	}
	if _, err := s.DB.Exec(`INSERT INTO events (session_id, player_id, at, type, data) VALUES ($1, $2, now(), 'error', '{}')`, s4, p3); err != nil {
		t.Fatal(err)
	}
	l, err := s.Live(ctx, 90*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if l != (LiveNow{Sessions: 1, Players: 1, EventsPerMinute: 1, ErrorsPerMinute: 1}) {
		t.Errorf("live = %+v", l)
	}
}

func TestUnlockChapterAddsOnceAndRepairsABadShape(t *testing.T) {
	s := testStore(t)
	seedPlay(t, s)
	ctx := context.Background()
	before, after, err := s.UnlockChapter(ctx, p1, "c2")
	if err != nil {
		t.Fatal(err)
	}
	if string(before) != `{}` || !jsonEq(after, `{"chapters":["c2"]}`) {
		t.Fatalf("first unlock: %s -> %s", before, after)
	}
	if _, after, _ = s.UnlockChapter(ctx, p1, "c2"); !jsonEq(after, `{"chapters":["c2"]}`) {
		t.Errorf("unlocking twice must not repeat it: %s", after)
	}
	if _, after, _ = s.UnlockChapter(ctx, p1, "c3"); !jsonEq(after, `{"chapters":["c2","c3"]}`) {
		t.Errorf("second chapter: %s", after)
	}
	for _, bad := range []string{`{"chapters":"c1","seen":1}`, `{"seen":1}`} {
		if err := s.PutProgress(ctx, p2, json.RawMessage(bad)); err != nil {
			t.Fatal(err)
		}
		if _, after, err := s.UnlockChapter(ctx, p2, "c2"); err != nil || !jsonEq(after, `{"chapters":["c2"],"seen":1}`) {
			t.Errorf("from %s: %s, %v (other fields kept, chapters made a list)", bad, after, err)
		}
	}
	if _, _, err := s.UnlockChapter(ctx, uuid.New(), "c2"); !errors.Is(err, ErrNotFound) {
		t.Errorf("unknown player: %v", err)
	}
}

func TestResetProgressAndDeleteSaveReturnWhatTheyRemoved(t *testing.T) {
	s := testStore(t)
	seedPlay(t, s)
	ctx := context.Background()
	_ = s.PutProgress(ctx, p1, json.RawMessage(`{"chapters":["c1","c2"]}`))
	_ = s.UnlockEnding(ctx, p1, "e1")
	_ = s.UnlockCollection(ctx, p1, "photo")
	snap, err := s.ResetProgress(ctx, p1)
	if err != nil {
		t.Fatal(err)
	}
	if !jsonEq(snap.Progress, `{"chapters":["c1","c2"]}`) || len(snap.Endings) != 1 || snap.Collection[0] != "photo" {
		t.Fatalf("snapshot = %+v", snap)
	}
	if p, _ := s.GetProgress(ctx, p1); string(p) != `{}` {
		t.Errorf("progress after reset = %s", p)
	}
	if e, _ := s.ListEndings(ctx, p1); len(e) != 0 {
		t.Errorf("endings after reset = %v", e)
	}
	if sv, _ := s.ListSaves(ctx, p1); len(sv) != 1 {
		t.Errorf("a reset keeps the saves: %v", sv)
	}
	if _, err := s.ResetProgress(ctx, uuid.New()); !errors.Is(err, ErrNotFound) {
		t.Errorf("unknown player: %v", err)
	}

	old, err := s.DeleteSaveReturning(ctx, p1, 0)
	if err != nil || old.Label != "Hall" || !jsonEq(old.Data, `{"scene":"hall"}`) {
		t.Fatalf("deleted = %+v, %v", old, err)
	}
	if _, err := s.DeleteSaveReturning(ctx, p1, 0); !errors.Is(err, ErrNotFound) {
		t.Errorf("second delete: %v", err)
	}
}

func TestConfigOverrideRowsAndAdminAccounts(t *testing.T) {
	s := testStore(t)
	ctx := context.Background()
	if err := s.SetConfigOverride(ctx, "hints.cap", json.RawMessage(`8`), "thinh"); err != nil {
		t.Fatal(err)
	}
	if err := s.SetConfigOverride(ctx, "hints.cap", json.RawMessage(`9`), "lan"); err != nil {
		t.Fatal(err)
	}
	rows, err := s.ConfigOverrideRows(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if r := rows["hints.cap"]; string(r.Value) != `9` || r.UpdatedBy != "lan" || r.UpdatedAt.IsZero() {
		t.Errorf("row = %+v", r)
	}
	if had, err := s.DeleteConfigOverride(ctx, "hints.cap"); !had || err != nil {
		t.Errorf("delete: %v %v", had, err)
	}
	if had, _ := s.DeleteConfigOverride(ctx, "hints.cap"); had {
		t.Error("deleting again must report there was none")
	}

	id, err := s.CreateAdmin(ctx, "lan", "x", "viewer")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateAdmin(ctx, "lan", "y", "admin"); !errors.Is(err, ErrExists) {
		t.Errorf("same name twice: %v", err)
	}
	role, off := "admin", true
	if err := s.UpdateAdmin(ctx, id, &role, nil); err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateAdmin(ctx, id, nil, &off); err != nil {
		t.Fatal(err)
	}
	list, err := s.ListAdmins(ctx)
	if err != nil || len(list) != 1 || list[0].Role != "admin" || !list[0].Disabled {
		t.Errorf("admins = %+v, %v", list, err)
	}
	if err := s.UpdateAdmin(ctx, 9999, &role, nil); !errors.Is(err, ErrNotFound) {
		t.Errorf("unknown account: %v", err)
	}
}

func jsonEq(got json.RawMessage, want string) bool {
	var a, b any
	if json.Unmarshal(got, &a) != nil || json.Unmarshal([]byte(want), &b) != nil {
		return false
	}
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return string(x) == string(y)
}
