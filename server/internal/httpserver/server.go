// Package httpserver wires routing, sessions, static serving (landing + game SPA
// + data content on ONE port) and the JSON API together.
package httpserver

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"

	"github.com/google/uuid"

	"github.com/hinhnhan/server/internal/adminauth"
	"github.com/hinhnhan/server/internal/cache"
	"github.com/hinhnhan/server/internal/config"
	"github.com/hinhnhan/server/internal/gameconfig"
	"github.com/hinhnhan/server/internal/logring"
	"github.com/hinhnhan/server/internal/store"
	"github.com/hinhnhan/server/internal/telemetry"
)

type Server struct {
	cfg   config.Config
	store *store.Store
	cache *cache.Cache
	live  *gameconfig.Live // tunable game settings: config/game.yaml + admin overrides
	limit *telemetry.Limiter
	// lockout counts wrong admin passwords per account and per address.
	lockout *adminauth.Lockout
	// logs keeps recent log lines for the admin (nil: none kept).
	logs *logring.Ring
	// liveClients counts the open admin realtime streams.
	liveClients atomic.Int64
	mux         *http.ServeMux
}

func New(cfg config.Config, st *store.Store, ca *cache.Cache, live *gameconfig.Live) *Server {
	s := &Server{cfg: cfg, store: st, cache: ca, live: live, limit: telemetry.NewLimiter(), lockout: adminauth.NewLockout(), mux: http.NewServeMux()}
	s.routes()
	return s
}

func (s *Server) Handler() http.Handler {
	return s.recover(s.logRequests(s.cors(s.mux)))
}

func (s *Server) routes() {
	// Data-driven game content + i18n string tables, served as static files.
	content := http.StripPrefix("/content/", http.FileServer(http.Dir(s.cfg.ContentDir)))
	s.mux.Handle("/content/", gzipStatic(noCacheIfDev(s.cfg, content)))

	// API
	s.mux.HandleFunc("GET /api/health", s.handleHealth)
	s.mux.HandleFunc("POST /api/session", s.handleSession)
	s.mux.HandleFunc("GET /api/config", s.handleConfig)
	s.mux.HandleFunc("POST /api/events", s.withPlayer(s.handleEvents))

	s.mux.HandleFunc("GET /api/settings", s.withPlayer(s.handleGetSettings))
	s.mux.HandleFunc("PUT /api/settings", s.withPlayer(s.handlePutSettings))

	s.mux.HandleFunc("GET /api/saves", s.withPlayer(s.handleListSaves))
	s.mux.HandleFunc("GET /api/saves/{slot}", s.withPlayer(s.handleGetSave))
	s.mux.HandleFunc("PUT /api/saves/{slot}", s.withPlayer(s.handlePutSave))
	s.mux.HandleFunc("DELETE /api/saves/{slot}", s.withPlayer(s.handleDeleteSave))

	s.mux.HandleFunc("GET /api/progress", s.withPlayer(s.handleGetProgress))
	s.mux.HandleFunc("PUT /api/progress", s.withPlayer(s.handlePutProgress))

	s.mux.HandleFunc("GET /api/collection", s.withPlayer(s.handleListCollection))
	s.mux.HandleFunc("POST /api/collection/{item}", s.withPlayer(s.handleUnlockCollection))

	s.mux.HandleFunc("GET /api/endings", s.withPlayer(s.handleListEndings))
	s.mux.HandleFunc("POST /api/endings/{ending}", s.withPlayer(s.handleUnlockEnding))

	// Admin. A viewer reads everything but the audit log and the accounts; changes
	// need the admin role and are written to the audit log.
	view := func(h adminHandler) http.HandlerFunc { return s.withAdmin(adminauth.RoleViewer, h) }
	edit := func(h adminHandler) http.HandlerFunc { return s.withAdmin(adminauth.RoleAdmin, h) }
	s.mux.HandleFunc("POST /api/admin/login", s.handleAdminLogin)
	s.mux.HandleFunc("POST /api/admin/logout", view(s.handleAdminLogout))
	s.mux.HandleFunc("GET /api/admin/me", view(s.handleAdminMe))
	s.mux.HandleFunc("POST /api/admin/password", view(s.handleAdminPassword))

	s.mux.HandleFunc("GET /api/admin/overview", view(s.handleAdminOverview))
	s.mux.HandleFunc("GET /api/admin/series", view(s.handleAdminSeries))
	s.mux.HandleFunc("GET /api/admin/funnel", view(s.handleAdminFunnel))
	s.mux.HandleFunc("GET /api/admin/funnel/{chapter}", view(s.handleAdminScenes))
	s.mux.HandleFunc("GET /api/admin/puzzles", view(s.handleAdminPuzzles))
	s.mux.HandleFunc("GET /api/admin/errors", view(s.handleAdminErrors))

	s.mux.HandleFunc("GET /api/admin/players", view(s.handleAdminPlayers))
	s.mux.HandleFunc("GET /api/admin/players/{id}", view(s.handleAdminPlayer))
	s.mux.HandleFunc("GET /api/admin/players/{id}/saves/{slot}", view(s.handleAdminSave))
	s.mux.HandleFunc("DELETE /api/admin/players/{id}/saves/{slot}", edit(s.handleAdminDeleteSave))
	s.mux.HandleFunc("POST /api/admin/players/{id}/chapters/{chapter}", edit(s.handleAdminUnlockChapter))
	s.mux.HandleFunc("POST /api/admin/players/{id}/reset", edit(s.handleAdminResetProgress))
	s.mux.HandleFunc("GET /api/admin/sessions", view(s.handleAdminSessions))
	s.mux.HandleFunc("GET /api/admin/sessions/{id}/events", view(s.handleAdminSessionEvents))
	s.mux.HandleFunc("GET /api/admin/saves", view(s.handleAdminSaves))

	s.mux.HandleFunc("GET /api/admin/config", view(s.handleAdminConfig))
	s.mux.HandleFunc("PUT /api/admin/config/{key}", edit(s.handleAdminConfigSet))
	s.mux.HandleFunc("DELETE /api/admin/config/{key}", edit(s.handleAdminConfigReset))

	s.mux.HandleFunc("GET /api/admin/logs", view(s.handleAdminLogs))
	s.mux.HandleFunc("GET /api/admin/live", view(s.handleAdminLive))

	s.mux.HandleFunc("GET /api/admin/audit", edit(s.handleAdminAudit))
	s.mux.HandleFunc("GET /api/admin/admins", edit(s.handleAdminAdmins))
	s.mux.HandleFunc("POST /api/admin/admins", edit(s.handleAdminCreateAdmin))
	s.mux.HandleFunc("PATCH /api/admin/admins/{id}", edit(s.handleAdminUpdateAdmin))

	// Landing page + game SPA + built assets.
	s.mux.Handle("/", gzipStatic(http.HandlerFunc(s.serveWeb)))
}

// serveWeb serves the landing page at "/", the game SPA at "/play[/*]", the admin site
// at "/admin", and every other path from the built web directory (Vite output).
func (s *Server) serveWeb(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Path
	switch {
	case p == "/" || p == "/index.html":
		// HTML must always be revalidated, or browsers keep an old build after a deploy.
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFile(w, r, filepath.Join(s.cfg.WebDist, "index.html"))
	case p == "/play" || p == "/play/" || strings.HasPrefix(p, "/play/"):
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFile(w, r, filepath.Join(s.cfg.WebDist, "play.html"))
	case p == "/admin" || p == "/admin/" || p == "/admin.html":
		// The admin site: never framed by another page (clickjacking), never indexed,
		// and no address of it leaks to the sites it links to.
		h := w.Header()
		h.Set("Cache-Control", "no-cache")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Content-Security-Policy", "frame-ancestors 'none'")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("X-Robots-Tag", "noindex, nofollow")
		h.Set("X-Content-Type-Options", "nosniff")
		http.ServeFile(w, r, filepath.Join(s.cfg.WebDist, "admin.html"))
	default:
		if strings.HasPrefix(p, "/assets/") {
			// Vite output is content-hashed, so it can be cached forever.
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		http.FileServer(http.Dir(s.cfg.WebDist)).ServeHTTP(w, r)
	}
}

// ---- sessions ----

const sessionCookie = "hn_sid"

func sessKey(sid string) string { return "sess:" + sid }

// resolvePlayer returns the player bound to the request's session cookie.
func (s *Server) resolvePlayer(r *http.Request) (uuid.UUID, bool) {
	c, err := r.Cookie(sessionCookie)
	if err != nil || c.Value == "" {
		return uuid.Nil, false
	}
	v, err := s.cache.Get(r.Context(), sessKey(c.Value))
	if err != nil {
		return uuid.Nil, false
	}
	pid, err := uuid.Parse(v)
	if err != nil {
		return uuid.Nil, false
	}
	// Refresh TTL.
	_ = s.cache.Set(r.Context(), sessKey(c.Value), v, s.cfg.SessionTTL)
	return pid, true
}

func (s *Server) newSession(w http.ResponseWriter, r *http.Request, pid uuid.UUID) {
	sid := uuid.NewString()
	_ = s.cache.Set(r.Context(), sessKey(sid), pid.String(), s.cfg.SessionTTL)
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    sid,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   s.cfg.IsProd(),
		Expires:  time.Now().Add(s.cfg.SessionTTL),
	})
}

type playerHandler func(http.ResponseWriter, *http.Request, uuid.UUID)

func (s *Server) withPlayer(h playerHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		pid, ok := s.resolvePlayer(r)
		if !ok {
			writeErr(w, http.StatusUnauthorized, "no_session", "call POST /api/session first")
			return
		}
		h(w, r, pid)
	}
}

// ---- middleware ----

func (s *Server) cors(next http.Handler) http.Handler {
	allow := map[string]bool{}
	for _, o := range strings.Split(s.cfg.CORSOrigins, ",") {
		if o = strings.TrimSpace(o); o != "" {
			allow[o] = true
		}
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" && allow[origin] {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Credentials", "true")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
			w.Header().Set("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS")
			w.Header().Set("Vary", "Origin")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w, status: 200}
		next.ServeHTTP(sw, r)
		if strings.HasPrefix(r.URL.Path, "/api/") {
			slog.Info("req", "method", r.Method, "path", r.URL.Path, "status", sw.status, "dur", time.Since(start).String())
		}
	})
}

func (s *Server) recover(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				slog.Error("panic", "err", rec, "path", r.URL.Path)
				writeErr(w, http.StatusInternalServerError, "internal", "internal error")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(c int) { w.status = c; w.ResponseWriter.WriteHeader(c) }

// Unwrap lets http.ResponseController reach the real writer (Flush, for the admin's
// realtime stream).
func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func noCacheIfDev(cfg config.Config, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Content JSON/i18n/art isn't hashed: never serve a stale copy.
		if cfg.IsProd() {
			w.Header().Set("Cache-Control", "no-cache")
		} else {
			w.Header().Set("Cache-Control", "no-store")
		}
		next.ServeHTTP(w, r)
	})
}

// ---- json helpers ----

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func writeRaw(w http.ResponseWriter, code int, raw json.RawMessage) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	if len(raw) == 0 {
		raw = json.RawMessage("null")
	}
	_, _ = w.Write(raw)
}

func writeErr(w http.ResponseWriter, code int, slug, msg string) {
	writeJSON(w, code, map[string]string{"error": slug, "message": msg})
}

func (s *Server) dbCheck(w http.ResponseWriter) bool {
	if !s.store.Healthy() {
		writeErr(w, http.StatusServiceUnavailable, "db_unavailable", "persistence disabled; using local save")
		return false
	}
	return true
}
