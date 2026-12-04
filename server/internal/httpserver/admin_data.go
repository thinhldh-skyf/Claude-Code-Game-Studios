package httpserver

// The admin's reports (overview, activity chart, chapter funnel, puzzles, errors), its
// players / sessions / saves tables, and the changes an admin may make to a player.
// Every limit (time range, page size, chart points) comes from the dashboard group of
// config/game.yaml.

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/hinhnhan/server/internal/store"
)

// ---- request parameters ----

// rangeParams reads ?from, ?to (RFC 3339, or a date YYYY-MM-DD in tz; a date "to"
// includes that whole day) and ?tz (an IANA zone, default UTC). With neither from nor
// to, the range is the last dashboard.defaultRangeDays.
func (s *Server) rangeParams(r *http.Request) (store.Range, string, error) {
	v := s.live.Current()
	q := r.URL.Query()
	tz := q.Get("tz")
	if tz == "" {
		tz = "UTC"
	}
	loc, err := time.LoadLocation(tz)
	if err != nil || tz == "Local" {
		return store.Range{}, "", fmt.Errorf("tz %q is not a time zone name like Asia/Ho_Chi_Minh", tz)
	}
	parse := func(name string, end bool) (time.Time, error) {
		raw := q.Get(name)
		if raw == "" {
			return time.Time{}, nil
		}
		if t, err := time.Parse(time.RFC3339, raw); err == nil {
			return t, nil
		}
		d, err := time.ParseInLocation("2006-01-02", raw, loc)
		if err != nil {
			return time.Time{}, fmt.Errorf("%s %q is not a date (2006-01-02) or a time (RFC 3339)", name, raw)
		}
		if end {
			d = d.AddDate(0, 0, 1)
		}
		return d, nil
	}
	from, err := parse("from", false)
	if err != nil {
		return store.Range{}, "", err
	}
	to, err := parse("to", true)
	if err != nil {
		return store.Range{}, "", err
	}
	def := time.Duration(v.Int("dashboard.defaultRangeDays")) * 24 * time.Hour
	switch {
	case to.IsZero() && from.IsZero():
		to = time.Now()
		from = to.Add(-def)
	case to.IsZero():
		to = time.Now()
	case from.IsZero():
		from = to.Add(-def)
	}
	if !from.Before(to) {
		return store.Range{}, "", errors.New("from must be before to")
	}
	if max := v.Int("dashboard.maxRangeDays"); to.Sub(from) > time.Duration(max)*24*time.Hour {
		return store.Range{}, "", fmt.Errorf("the range is longer than %d days (dashboard.maxRangeDays)", max)
	}
	return store.Range{From: from, To: to}, tz, nil
}

// pageParams reads ?limit (default dashboard.pageSize, at most dashboard.maxPageSize)
// and ?offset.
func (s *Server) pageParams(r *http.Request) (limit, offset int, err error) {
	v := s.live.Current()
	limit = v.Int("dashboard.pageSize")
	if raw := r.URL.Query().Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > v.Int("dashboard.maxPageSize") {
			return 0, 0, fmt.Errorf("limit must be 1 to %d (dashboard.maxPageSize)", v.Int("dashboard.maxPageSize"))
		}
		limit = n
	}
	if raw := r.URL.Query().Get("offset"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 0 || n > 10_000_000 {
			return 0, 0, errors.New("offset must be a whole number, 0 or more")
		}
		offset = n
	}
	return limit, offset, nil
}

// uuidParam reads a uuid from the path, or writes a 400.
func uuidParam(w http.ResponseWriter, r *http.Request, name string) (uuid.UUID, bool) {
	id, err := uuid.Parse(r.PathValue(name))
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad_id", name+" must be a uuid")
		return uuid.Nil, false
	}
	return id, true
}

// bad writes a 400 for a parameter error.
func bad(w http.ResponseWriter, err error) {
	writeErr(w, http.StatusBadRequest, "bad_param", err.Error())
}

// dbFail logs a database error and writes a 500 that does not show it.
func dbFail(w http.ResponseWriter, r *http.Request, err error) {
	slog.Error("admin query failed", "path", r.URL.Path, "err", err)
	writeErr(w, http.StatusInternalServerError, "db_error", "the database query failed; see the server log")
}

// ---- content ----

// chapterMeta is a chapter as content/game.json lists it.
type chapterMeta struct {
	ID       string `json:"id"`
	Order    int    `json:"order"`
	TitleKey string `json:"titleKey"`
	Playable bool   `json:"playable"`
}

// chapters reads the chapter list from content/game.json (the same file the game
// loads), in order. It is read each time: it is small and may change on deploy.
func (s *Server) chapters() ([]chapterMeta, error) {
	b, err := os.ReadFile(filepath.Join(s.cfg.ContentDir, "game.json"))
	if err != nil {
		return nil, err
	}
	var g struct {
		Chapters []chapterMeta `json:"chapters"`
	}
	if err := json.Unmarshal(b, &g); err != nil {
		return nil, err
	}
	return g.Chapters, nil
}

// ---- reports ----

func (s *Server) handleAdminOverview(w http.ResponseWriter, r *http.Request, _ adminCtx) {
	rg, _, err := s.rangeParams(r)
	if err != nil {
		bad(w, err)
		return
	}
	window := time.Duration(s.live.Current().Int("dashboard.liveWindowSec")) * time.Second
	o, err := s.store.Overview(r.Context(), rg, window)
	if err != nil {
		dbFail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, o)
}

// seriesBucket picks ?bucket (hour | day; by default hour for a range of two days or
// less) and refuses a chart of more than dashboard.maxSeriesPoints buckets.
func (s *Server) seriesBucket(r *http.Request, rg store.Range) (string, error) {
	b := r.URL.Query().Get("bucket")
	span := rg.To.Sub(rg.From)
	if b == "" {
		b = "day"
		if span <= 48*time.Hour {
			b = "hour"
		}
	}
	size := map[string]time.Duration{"hour": time.Hour, "day": 24 * time.Hour}[b]
	if size == 0 {
		return "", fmt.Errorf("bucket %q is not hour or day", b)
	}
	max := s.live.Current().Int("dashboard.maxSeriesPoints")
	if n := int(math.Ceil(float64(span)/float64(size))) + 1; n > max {
		return "", fmt.Errorf("%d %s buckets is more than %d (dashboard.maxSeriesPoints); pick a shorter range or a bigger bucket", n, b, max)
	}
	return b, nil
}

func (s *Server) handleAdminSeries(w http.ResponseWriter, r *http.Request, _ adminCtx) {
	rg, tz, err := s.rangeParams(r)
	if err != nil {
		bad(w, err)
		return
	}
	bucket, err := s.seriesBucket(r, rg)
	if err != nil {
		bad(w, err)
		return
	}
	pts, err := s.store.Series(r.Context(), rg, bucket, tz)
	if err != nil {
		dbFail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"bucket": bucket, "tz": tz, "points": pts})
}

// funnelRow is a chapter's funnel line, with its title key for the admin to translate.
type funnelRow struct {
	chapterMeta
	Started  int64 `json:"started"`
	Finished int64 `json:"finished"`
}

// handleAdminFunnel lists every chapter in game.json order with how many players
// started and finished it, then any chapter the events name that game.json does not.
func (s *Server) handleAdminFunnel(w http.ResponseWriter, r *http.Request, _ adminCtx) {
	rg, _, err := s.rangeParams(r)
	if err != nil {
		bad(w, err)
		return
	}
	chs, err := s.chapters()
	if err != nil {
		slog.Error("admin funnel: cannot read game.json", "err", err)
		writeErr(w, http.StatusInternalServerError, "content", "cannot read content/game.json")
		return
	}
	counts, err := s.store.Funnel(r.Context(), rg)
	if err != nil {
		dbFail(w, r, err)
		return
	}
	out := []funnelRow{}
	for _, c := range chs {
		f := counts[c.ID]
		delete(counts, c.ID)
		out = append(out, funnelRow{chapterMeta: c, Started: f.Started, Finished: f.Finished})
	}
	extra := make([]string, 0, len(counts))
	for id := range counts {
		extra = append(extra, id)
	}
	sort.Strings(extra)
	for _, id := range extra {
		f := counts[id]
		out = append(out, funnelRow{chapterMeta: chapterMeta{ID: id}, Started: f.Started, Finished: f.Finished})
	}
	writeJSON(w, http.StatusOK, out)
}

var idPattern = regexp.MustCompile(`^[A-Za-z0-9_.\-]{1,64}$`)

func (s *Server) handleAdminScenes(w http.ResponseWriter, r *http.Request, _ adminCtx) {
	rg, _, err := s.rangeParams(r)
	if err != nil {
		bad(w, err)
		return
	}
	ch := r.PathValue("chapter")
	if !idPattern.MatchString(ch) {
		bad(w, errors.New("chapter must be an id like c1"))
		return
	}
	rows, err := s.store.Scenes(r.Context(), rg, ch)
	if err != nil {
		dbFail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, rows)
}

func (s *Server) handleAdminPuzzles(w http.ResponseWriter, r *http.Request, _ adminCtx) {
	rg, _, err := s.rangeParams(r)
	if err != nil {
		bad(w, err)
		return
	}
	ch := r.URL.Query().Get("chapter")
	if ch != "" && !idPattern.MatchString(ch) {
		bad(w, errors.New("chapter must be an id like c1"))
		return
	}
	rows, err := s.store.Puzzles(r.Context(), rg, ch)
	if err != nil {
		dbFail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, rows)
}

func (s *Server) handleAdminErrors(w http.ResponseWriter, r *http.Request, _ adminCtx) {
	rg, _, err := s.rangeParams(r)
	if err != nil {
		bad(w, err)
		return
	}
	limit, _, err := s.pageParams(r)
	if err != nil {
		bad(w, err)
		return
	}
	rows, err := s.store.Errors(r.Context(), rg, limit)
	if err != nil {
		dbFail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, rows)
}

// ---- players, sessions, saves ----

var idPrefixPattern = regexp.MustCompile(`^[0-9a-f\-]{1,36}$`)

func (s *Server) handleAdminPlayers(w http.ResponseWriter, r *http.Request, _ adminCtx) {
	limit, offset, err := s.pageParams(r)
	if err != nil {
		bad(w, err)
		return
	}
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	if q != "" && !idPrefixPattern.MatchString(q) {
		bad(w, errors.New("q is the start of a player id (hex digits and dashes)"))
		return
	}
	page, err := s.store.Players(r.Context(), q, limit, offset)
	if err != nil {
		dbFail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, page)
}

func (s *Server) handleAdminPlayer(w http.ResponseWriter, r *http.Request, _ adminCtx) {
	id, ok := uuidParam(w, r, "id")
	if !ok {
		return
	}
	d, err := s.store.PlayerDetail(r.Context(), id, s.live.Current().Int("dashboard.pageSize"))
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not_found", "no such player")
		return
	}
	if err != nil {
		dbFail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, d)
}

// adminSlot reads a save slot number from the path. Any slot that may hold a save is
// accepted, also one above the current saves.slots (the count may have been lowered).
func adminSlot(w http.ResponseWriter, r *http.Request) (int, bool) {
	n, err := strconv.Atoi(r.PathValue("slot"))
	if err != nil || n < 0 || n > 999 {
		writeErr(w, http.StatusBadRequest, "bad_slot", "slot must be a whole number from 0")
		return 0, false
	}
	return n, true
}

func (s *Server) handleAdminSave(w http.ResponseWriter, r *http.Request, _ adminCtx) {
	id, ok := uuidParam(w, r, "id")
	if !ok {
		return
	}
	slot, ok := adminSlot(w, r)
	if !ok {
		return
	}
	data, err := s.store.GetSave(r.Context(), id, slot)
	if err != nil {
		dbFail(w, r, err)
		return
	}
	if data == nil {
		writeErr(w, http.StatusNotFound, "not_found", "empty slot")
		return
	}
	writeRaw(w, http.StatusOK, data)
}

func (s *Server) handleAdminSessions(w http.ResponseWriter, r *http.Request, _ adminCtx) {
	limit, offset, err := s.pageParams(r)
	if err != nil {
		bad(w, err)
		return
	}
	var f store.SessionFilter
	if p := r.URL.Query().Get("player"); p != "" {
		if f.Player, err = uuid.Parse(p); err != nil {
			bad(w, errors.New("player must be a uuid"))
			return
		}
	}
	// A time range only when one is asked for; otherwise every session.
	if q := r.URL.Query(); q.Get("from") != "" || q.Get("to") != "" {
		rg, _, err := s.rangeParams(r)
		if err != nil {
			bad(w, err)
			return
		}
		f.Range = &rg
	}
	page, err := s.store.Sessions(r.Context(), f, limit, offset)
	if err != nil {
		dbFail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, page)
}

func (s *Server) handleAdminSessionEvents(w http.ResponseWriter, r *http.Request, _ adminCtx) {
	id, ok := uuidParam(w, r, "id")
	if !ok {
		return
	}
	evs, err := s.store.SessionEvents(r.Context(), id, s.live.Current().Int("dashboard.sessionEventsMax"))
	if err != nil {
		dbFail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, evs)
}

func (s *Server) handleAdminSaves(w http.ResponseWriter, r *http.Request, _ adminCtx) {
	limit, offset, err := s.pageParams(r)
	if err != nil {
		bad(w, err)
		return
	}
	ch := r.URL.Query().Get("chapter")
	if ch != "" && !idPattern.MatchString(ch) {
		bad(w, errors.New("chapter must be an id like c1"))
		return
	}
	var pid uuid.UUID
	if p := r.URL.Query().Get("player"); p != "" {
		if pid, err = uuid.Parse(p); err != nil {
			bad(w, errors.New("player must be a uuid"))
			return
		}
	}
	page, err := s.store.Saves(r.Context(), pid, ch, limit, offset)
	if err != nil {
		dbFail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, page)
}

// ---- changes to a player (admin role; each one audited) ----

func (s *Server) handleAdminDeleteSave(w http.ResponseWriter, r *http.Request, a adminCtx) {
	id, ok := uuidParam(w, r, "id")
	if !ok {
		return
	}
	slot, ok := adminSlot(w, r)
	if !ok {
		return
	}
	old, err := s.store.DeleteSaveReturning(r.Context(), id, slot)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not_found", "empty slot")
		return
	}
	if err != nil {
		dbFail(w, r, err)
		return
	}
	// The whole save goes in the audit log, so a mistaken delete can be put back.
	s.audit(r.Context(), a, "save_delete", fmt.Sprintf("player:%s slot:%d", id, slot), old, nil)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminUnlockChapter(w http.ResponseWriter, r *http.Request, a adminCtx) {
	id, ok := uuidParam(w, r, "id")
	if !ok {
		return
	}
	ch := r.PathValue("chapter")
	chs, err := s.chapters()
	if err != nil {
		slog.Error("admin unlock: cannot read game.json", "err", err)
		writeErr(w, http.StatusInternalServerError, "content", "cannot read content/game.json")
		return
	}
	known := false
	for _, c := range chs {
		known = known || c.ID == ch
	}
	if !known {
		writeErr(w, http.StatusBadRequest, "bad_chapter", "no chapter "+strconv.Quote(ch)+" in content/game.json")
		return
	}
	before, after, err := s.store.UnlockChapter(r.Context(), id, ch)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not_found", "no such player")
		return
	}
	if err != nil {
		dbFail(w, r, err)
		return
	}
	s.audit(r.Context(), a, "chapter_unlock", "player:"+id.String()+" chapter:"+ch, json.RawMessage(before), json.RawMessage(after))
	writeRaw(w, http.StatusOK, after)
}

func (s *Server) handleAdminResetProgress(w http.ResponseWriter, r *http.Request, a adminCtx) {
	id, ok := uuidParam(w, r, "id")
	if !ok {
		return
	}
	snap, err := s.store.ResetProgress(r.Context(), id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not_found", "no such player")
		return
	}
	if err != nil {
		dbFail(w, r, err)
		return
	}
	s.audit(r.Context(), a, "progress_reset", "player:"+id.String(), snap, nil)
	w.WriteHeader(http.StatusNoContent)
}
