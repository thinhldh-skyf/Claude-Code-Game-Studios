package store

// Read-only reports for the admin dashboard, built from play_sessions and events.
// Every report takes a time range [From, To); time buckets are cut in the admin's time
// zone (an IANA name the handler has already checked).

import (
	"context"
	"database/sql"
	"encoding/json"
	"time"

	"github.com/google/uuid"
)

// Range is a half-open time range [From, To).
type Range struct {
	From, To time.Time
}

// Overview is the dashboard's headline numbers for a range.
type Overview struct {
	PlayersTotal    int64            `json:"playersTotal"`
	PlayersNew      int64            `json:"playersNew"`
	PlayersActive   int64            `json:"playersActive"`
	Sessions        int64            `json:"sessions"`
	PlayMsTotal     int64            `json:"playMsTotal"`
	PlayMsMedian    float64          `json:"playMsMedian"`
	LiveSessions    int64            `json:"liveSessions"`
	SavesTotal      int64            `json:"savesTotal"`
	ChaptersEnded   int64            `json:"chaptersEnded"`
	PuzzlesSolved   int64            `json:"puzzlesSolved"`
	Hints           int64            `json:"hints"`
	Errors          int64            `json:"errors"`
	Devices         map[string]int64 `json:"devices"`
	Locales         map[string]int64 `json:"locales"`
	LiveWindowSecs  int              `json:"liveWindowSecs"`
	RangeFrom       time.Time        `json:"from"`
	RangeTo         time.Time        `json:"to"`
	SessionsEndedOK int64            `json:"sessionsEndedOk"` // closed with the page-close send
}

// Overview counts players, sessions, play time and key events in the range. A session
// is "live" when heard from within liveWindow and not yet closed.
func (s *Store) Overview(ctx context.Context, rg Range, liveWindow time.Duration) (Overview, error) {
	o := Overview{Devices: map[string]int64{}, Locales: map[string]int64{}, LiveWindowSecs: int(liveWindow.Seconds()), RangeFrom: rg.From, RangeTo: rg.To}
	if s.DB == nil {
		return o, ErrUnavailable
	}
	err := s.DB.QueryRowContext(ctx, `
		SELECT
			(SELECT count(*) FROM players),
			(SELECT count(*) FROM players WHERE created_at >= $1 AND created_at < $2),
			(SELECT count(DISTINCT player_id) FROM play_sessions WHERE started_at < $2 AND last_seen_at >= $1),
			(SELECT count(*) FROM play_sessions WHERE started_at >= $1 AND started_at < $2),
			(SELECT count(*) FROM play_sessions WHERE started_at >= $1 AND started_at < $2 AND ended_at IS NOT NULL),
			(SELECT coalesce(sum(active_ms), 0) FROM play_sessions WHERE started_at >= $1 AND started_at < $2),
			(SELECT coalesce(percentile_cont(0.5) WITHIN GROUP (ORDER BY active_ms), 0) FROM play_sessions WHERE started_at >= $1 AND started_at < $2),
			(SELECT count(*) FROM play_sessions WHERE ended_at IS NULL AND last_seen_at > now() - make_interval(secs => $3)),
			(SELECT count(*) FROM saves),
			count(*) FILTER (WHERE type = 'chapter_end'),
			count(*) FILTER (WHERE type = 'puzzle_solve'),
			count(*) FILTER (WHERE type = 'hint'),
			count(*) FILTER (WHERE type = 'error')
		FROM events WHERE at >= $1 AND at < $2`,
		rg.From, rg.To, liveWindow.Seconds()).Scan(
		&o.PlayersTotal, &o.PlayersNew, &o.PlayersActive, &o.Sessions, &o.SessionsEndedOK,
		&o.PlayMsTotal, &o.PlayMsMedian, &o.LiveSessions, &o.SavesTotal,
		&o.ChaptersEnded, &o.PuzzlesSolved, &o.Hints, &o.Errors)
	if err != nil {
		return o, err
	}
	for col, into := range map[string]map[string]int64{"device": o.Devices, "locale": o.Locales} {
		// col is one of two constants above, never input.
		rows, err := s.DB.QueryContext(ctx, `
			SELECT coalesce(NULLIF(`+col+`, ''), 'unknown'), count(*) FROM play_sessions
			WHERE started_at >= $1 AND started_at < $2 GROUP BY 1`, rg.From, rg.To)
		if err != nil {
			return o, err
		}
		for rows.Next() {
			var k string
			var n int64
			if err := rows.Scan(&k, &n); err != nil {
				rows.Close()
				return o, err
			}
			into[k] = n
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return o, err
		}
	}
	return o, nil
}

// SeriesPoint is one time bucket of the activity chart. T is the bucket's start in
// the admin's time zone, "2006-01-02T15:04", without an offset.
type SeriesPoint struct {
	T             string `json:"t"`
	Sessions      int64  `json:"sessions"`
	Players       int64  `json:"players"`
	NewPlayers    int64  `json:"newPlayers"`
	PlayMs        int64  `json:"playMs"`
	ChaptersEnded int64  `json:"chaptersEnded"`
	PuzzlesSolved int64  `json:"puzzlesSolved"`
	Hints         int64  `json:"hints"`
	Errors        int64  `json:"errors"`
}

// Series buckets activity by bucket ("hour" or "day", checked by the caller) in tz.
// Every bucket in the range is returned, empty ones as zeros.
func (s *Store) Series(ctx context.Context, rg Range, bucket, tz string) ([]SeriesPoint, error) {
	if s.DB == nil {
		return nil, ErrUnavailable
	}
	rows, err := s.DB.QueryContext(ctx, `
		WITH b AS (
			SELECT generate_series(
				date_trunc($3::text, $1::timestamptz AT TIME ZONE $4::text),
				date_trunc($3::text, ($2::timestamptz - interval '1 microsecond') AT TIME ZONE $4::text),
				('1 ' || $3::text)::interval) AS t
		), ss AS (
			SELECT date_trunc($3::text, started_at AT TIME ZONE $4::text) AS t,
				count(*) AS sessions, count(DISTINCT player_id) AS players, sum(active_ms) AS play_ms
			FROM play_sessions WHERE started_at >= $1 AND started_at < $2 GROUP BY 1
		), np AS (
			SELECT date_trunc($3::text, created_at AT TIME ZONE $4::text) AS t, count(*) AS n
			FROM players WHERE created_at >= $1 AND created_at < $2 GROUP BY 1
		), ev AS (
			SELECT date_trunc($3::text, at AT TIME ZONE $4::text) AS t,
				count(*) FILTER (WHERE type = 'chapter_end') AS chapters,
				count(*) FILTER (WHERE type = 'puzzle_solve') AS solves,
				count(*) FILTER (WHERE type = 'hint') AS hints,
				count(*) FILTER (WHERE type = 'error') AS errors
			FROM events WHERE at >= $1 AND at < $2 GROUP BY 1
		)
		SELECT to_char(b.t, 'YYYY-MM-DD"T"HH24:MI'),
			coalesce(ss.sessions, 0), coalesce(ss.players, 0), coalesce(np.n, 0), coalesce(ss.play_ms, 0),
			coalesce(ev.chapters, 0), coalesce(ev.solves, 0), coalesce(ev.hints, 0), coalesce(ev.errors, 0)
		FROM b LEFT JOIN ss USING (t) LEFT JOIN np USING (t) LEFT JOIN ev USING (t)
		ORDER BY b.t`, rg.From, rg.To, bucket, tz)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SeriesPoint{}
	for rows.Next() {
		var p SeriesPoint
		if err := rows.Scan(&p.T, &p.Sessions, &p.Players, &p.NewPlayers, &p.PlayMs, &p.ChaptersEnded, &p.PuzzlesSolved, &p.Hints, &p.Errors); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// ChapterFunnel is how many players started and finished a chapter in the range.
type ChapterFunnel struct {
	Chapter  string `json:"chapter"`
	Started  int64  `json:"started"`
	Finished int64  `json:"finished"`
}

// Funnel counts distinct players per chapter with a chapter_start and a chapter_end
// event in the range, keyed by chapter id.
func (s *Store) Funnel(ctx context.Context, rg Range) (map[string]ChapterFunnel, error) {
	if s.DB == nil {
		return nil, ErrUnavailable
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT chapter,
			count(DISTINCT player_id) FILTER (WHERE type = 'chapter_start'),
			count(DISTINCT player_id) FILTER (WHERE type = 'chapter_end')
		FROM events
		WHERE at >= $1 AND at < $2 AND type IN ('chapter_start', 'chapter_end') AND chapter <> ''
		GROUP BY chapter`, rg.From, rg.To)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]ChapterFunnel{}
	for rows.Next() {
		var f ChapterFunnel
		if err := rows.Scan(&f.Chapter, &f.Started, &f.Finished); err != nil {
			return nil, err
		}
		out[f.Chapter] = f
	}
	return out, rows.Err()
}

// SceneReach is how many players entered a scene, and how often it was entered.
type SceneReach struct {
	Scene   string `json:"scene"`
	Players int64  `json:"players"`
	Visits  int64  `json:"visits"`
}

// Scenes lists a chapter's scenes by how many players reached them, most first.
func (s *Store) Scenes(ctx context.Context, rg Range, chapter string) ([]SceneReach, error) {
	if s.DB == nil {
		return nil, ErrUnavailable
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT scene, count(DISTINCT player_id), count(*) FROM events
		WHERE at >= $1 AND at < $2 AND type = 'scene_enter' AND chapter = $3 AND scene <> ''
		GROUP BY scene ORDER BY 2 DESC, 3 DESC, 1`, rg.From, rg.To, chapter)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SceneReach{}
	for rows.Next() {
		var x SceneReach
		if err := rows.Scan(&x.Scene, &x.Players, &x.Visits); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

// PuzzleStat is one puzzle's numbers in the range. Opened and Solved count play
// sessions; MedianSolveSec is from the first open to the first solve in a session,
// nil when nobody solved it.
type PuzzleStat struct {
	Chapter        string   `json:"chapter"`
	Puzzle         string   `json:"puzzle"`
	Opened         int64    `json:"opened"`
	Solved         int64    `json:"solved"`
	Wrong          int64    `json:"wrong"`
	Hints          int64    `json:"hints"`
	FreeHints      int64    `json:"freeHints"`
	MedianSolveSec *float64 `json:"medianSolveSec"`
}

// Puzzles reports every puzzle (or hint target) seen in the range, optionally for one chapter.
func (s *Store) Puzzles(ctx context.Context, rg Range, chapter string) ([]PuzzleStat, error) {
	if s.DB == nil {
		return nil, ErrUnavailable
	}
	rows, err := s.DB.QueryContext(ctx, `
		WITH per AS (
			SELECT chapter, puzzle, session_id,
				min(at) FILTER (WHERE type = 'puzzle_open') AS opened_at,
				min(at) FILTER (WHERE type = 'puzzle_solve') AS solved_at,
				count(*) FILTER (WHERE type = 'puzzle_wrong') AS wrong,
				count(*) FILTER (WHERE type = 'hint') AS hints,
				count(*) FILTER (WHERE type = 'hint' AND data->>'free' = 'true') AS free_hints
			FROM events
			WHERE at >= $1 AND at < $2 AND puzzle <> ''
				AND type IN ('puzzle_open', 'puzzle_solve', 'puzzle_wrong', 'hint')
				AND ($3 = '' OR chapter = $3)
			GROUP BY chapter, puzzle, session_id
		)
		SELECT chapter, puzzle,
			count(*) FILTER (WHERE opened_at IS NOT NULL),
			count(*) FILTER (WHERE solved_at IS NOT NULL),
			sum(wrong), sum(hints), sum(free_hints),
			percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM solved_at - opened_at))
				FILTER (WHERE solved_at >= opened_at)
		FROM per GROUP BY chapter, puzzle ORDER BY chapter, puzzle`, rg.From, rg.To, chapter)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PuzzleStat{}
	for rows.Next() {
		var p PuzzleStat
		var med sql.NullFloat64
		if err := rows.Scan(&p.Chapter, &p.Puzzle, &p.Opened, &p.Solved, &p.Wrong, &p.Hints, &p.FreeHints, &med); err != nil {
			return nil, err
		}
		if med.Valid {
			p.MedianSolveSec = &med.Float64
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// ErrorGroup is one distinct client error (same message and place) in the range.
type ErrorGroup struct {
	Message  string    `json:"message"`
	Where    string    `json:"where"`
	Count    int64     `json:"count"`
	Sessions int64     `json:"sessions"`
	First    time.Time `json:"first"`
	Last     time.Time `json:"last"`
	Chapter  string    `json:"chapter"` // where it last happened
	Scene    string    `json:"scene"`
	Version  string    `json:"version"`
}

// Errors groups the game's error events, most frequent first.
func (s *Store) Errors(ctx context.Context, rg Range, limit int) ([]ErrorGroup, error) {
	if s.DB == nil {
		return nil, ErrUnavailable
	}
	rows, err := s.DB.QueryContext(ctx, `
		SELECT coalesce(e.data->>'message', ''), coalesce(e.data->>'where', ''),
			count(*), count(DISTINCT e.session_id), min(e.at), max(e.at),
			(array_agg(e.chapter ORDER BY e.at DESC))[1],
			(array_agg(e.scene ORDER BY e.at DESC))[1],
			(array_agg(ps.version ORDER BY e.at DESC))[1]
		FROM events e JOIN play_sessions ps ON ps.id = e.session_id
		WHERE e.type = 'error' AND e.at >= $1 AND e.at < $2
		GROUP BY 1, 2 ORDER BY 3 DESC, 6 DESC LIMIT $3`, rg.From, rg.To, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ErrorGroup{}
	for rows.Next() {
		var g ErrorGroup
		if err := rows.Scan(&g.Message, &g.Where, &g.Count, &g.Sessions, &g.First, &g.Last, &g.Chapter, &g.Scene, &g.Version); err != nil {
			return nil, err
		}
		out = append(out, g)
	}
	return out, rows.Err()
}

// Event is one stored play event, as the admin sees it.
type Event struct {
	ID      int64           `json:"id"`
	Session uuid.UUID       `json:"session"`
	Player  uuid.UUID       `json:"player"`
	At      time.Time       `json:"at"`
	Type    string          `json:"type"`
	Chapter string          `json:"chapter,omitempty"`
	Scene   string          `json:"scene,omitempty"`
	Puzzle  string          `json:"puzzle,omitempty"`
	Data    json.RawMessage `json:"data,omitempty"`
}

const eventCols = `id, session_id, player_id, at, type, chapter, scene, puzzle, data`

func scanEvents(rows *sql.Rows) ([]Event, error) {
	defer rows.Close()
	out := []Event{}
	for rows.Next() {
		var e Event
		var data []byte
		if err := rows.Scan(&e.ID, &e.Session, &e.Player, &e.At, &e.Type, &e.Chapter, &e.Scene, &e.Puzzle, &data); err != nil {
			return nil, err
		}
		if string(data) != "{}" {
			e.Data = data
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// SessionEvents is one play session's events in order, at most limit.
func (s *Store) SessionEvents(ctx context.Context, session uuid.UUID, limit int) ([]Event, error) {
	if s.DB == nil {
		return nil, ErrUnavailable
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT `+eventCols+` FROM events WHERE session_id = $1 ORDER BY at, id LIMIT $2`, session, limit)
	if err != nil {
		return nil, err
	}
	return scanEvents(rows)
}

// RecentEvents is the newest limit events, oldest first.
func (s *Store) RecentEvents(ctx context.Context, limit int) ([]Event, error) {
	if s.DB == nil {
		return nil, ErrUnavailable
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT * FROM (SELECT `+eventCols+` FROM events ORDER BY id DESC LIMIT $1) x ORDER BY id`, limit)
	if err != nil {
		return nil, err
	}
	return scanEvents(rows)
}

// EventsAfter is the events stored after the one with id after, oldest first, at most limit.
func (s *Store) EventsAfter(ctx context.Context, after int64, limit int) ([]Event, error) {
	if s.DB == nil {
		return nil, ErrUnavailable
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT `+eventCols+` FROM events WHERE id > $1 ORDER BY id LIMIT $2`, after, limit)
	if err != nil {
		return nil, err
	}
	return scanEvents(rows)
}

// LiveNow is the realtime page's counters.
type LiveNow struct {
	Sessions        int64 `json:"sessions"`
	Players         int64 `json:"players"`
	EventsPerMinute int64 `json:"eventsPerMinute"`
	ErrorsPerMinute int64 `json:"errorsPerMinute"`
}

// Live counts the sessions heard from within window and not closed, and the events of
// the last minute.
func (s *Store) Live(ctx context.Context, window time.Duration) (LiveNow, error) {
	var l LiveNow
	if s.DB == nil {
		return l, ErrUnavailable
	}
	err := s.DB.QueryRowContext(ctx, `
		SELECT
			(SELECT count(*) FROM play_sessions WHERE ended_at IS NULL AND last_seen_at > now() - make_interval(secs => $1)),
			(SELECT count(DISTINCT player_id) FROM play_sessions WHERE ended_at IS NULL AND last_seen_at > now() - make_interval(secs => $1)),
			count(*), count(*) FILTER (WHERE type = 'error')
		FROM events WHERE at > now() - interval '1 minute'`, window.Seconds()).Scan(
		&l.Sessions, &l.Players, &l.EventsPerMinute, &l.ErrorsPerMinute)
	return l, err
}
