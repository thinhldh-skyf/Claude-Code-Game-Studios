package httpserver

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"

	"github.com/google/uuid"
)

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"status":   "ok",
		"env":      s.cfg.Env,
		"postgres": s.store.Healthy(),
		"redis":    s.cache.Healthy(),
	})
}

type sessionReq struct {
	Locale string `json:"locale"`
}

// handleSession returns the existing player for this browser or creates a guest.
func (s *Server) handleSession(w http.ResponseWriter, r *http.Request) {
	var req sessionReq
	_ = json.NewDecoder(io.LimitReader(r.Body, 1<<10)).Decode(&req)
	locale := req.Locale
	if locale != "en" && locale != "vi" {
		locale = "vi"
	}

	if pid, ok := s.resolvePlayer(r); ok {
		if s.store.Healthy() {
			_ = s.store.EnsurePlayer(r.Context(), pid, locale)
		}
		writeJSON(w, http.StatusOK, map[string]any{"playerId": pid, "locale": locale, "returning": true})
		return
	}

	pid := uuid.New()
	if s.store.Healthy() {
		if err := s.store.EnsurePlayer(r.Context(), pid, locale); err != nil {
			// Persistence down: still hand out a session so the client can run
			// on localStorage. The id just won't be backed by Postgres yet.
			writeJSON(w, http.StatusOK, map[string]any{"playerId": pid, "locale": locale, "persisted": false})
			s.newSession(w, r, pid)
			return
		}
	}
	s.newSession(w, r, pid)
	writeJSON(w, http.StatusOK, map[string]any{"playerId": pid, "locale": locale, "returning": false, "persisted": s.store.Healthy()})
}

// handleConfig sends the game its tunable settings: the YAML defaults with the admin's
// overrides applied, client-scoped only. It needs no session (it is read at boot) and
// works with the database down (the defaults, or the last values read, apply).
func (s *Server) handleConfig(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, s.live.Schema.Nested(s.live.Current(), "client"))
}

// maxBody is the largest JSON body the API accepts for saves, settings and progress.
func (s *Server) maxBody() int64 { return int64(s.live.Current().Int("saves.maxBodyKB")) << 10 }

// ---- settings ----

func (s *Server) handleGetSettings(w http.ResponseWriter, r *http.Request, pid uuid.UUID) {
	if !s.dbCheck(w) {
		return
	}
	data, err := s.store.GetSettings(r.Context(), pid)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
		return
	}
	writeRaw(w, http.StatusOK, data)
}

func (s *Server) handlePutSettings(w http.ResponseWriter, r *http.Request, pid uuid.UUID) {
	if !s.dbCheck(w) {
		return
	}
	body, err := readJSONBody(r, s.maxBody())
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad_json", err.Error())
		return
	}
	if err := s.store.PutSettings(r.Context(), pid, body); err != nil {
		writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// ---- saves ----

func (s *Server) handleListSaves(w http.ResponseWriter, r *http.Request, pid uuid.UUID) {
	if !s.dbCheck(w) {
		return
	}
	metas, err := s.store.ListSaves(r.Context(), pid)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, metas)
}

func (s *Server) handleGetSave(w http.ResponseWriter, r *http.Request, pid uuid.UUID) {
	if !s.dbCheck(w) {
		return
	}
	slot, ok := s.slotParam(w, r)
	if !ok {
		return
	}
	data, err := s.store.GetSave(r.Context(), pid, slot)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
		return
	}
	if data == nil {
		writeErr(w, http.StatusNotFound, "no_save", "empty slot")
		return
	}
	writeRaw(w, http.StatusOK, data)
}

type putSaveReq struct {
	Label   string          `json:"label"`
	Chapter string          `json:"chapter"`
	Data    json.RawMessage `json:"data"`
}

func (s *Server) handlePutSave(w http.ResponseWriter, r *http.Request, pid uuid.UUID) {
	if !s.dbCheck(w) {
		return
	}
	slot, ok := s.slotParam(w, r)
	if !ok {
		return
	}
	var req putSaveReq
	if err := json.NewDecoder(io.LimitReader(r.Body, s.maxBody())).Decode(&req); err != nil || len(req.Data) == 0 {
		writeErr(w, http.StatusBadRequest, "bad_json", "expected {data,label,chapter}")
		return
	}
	if err := s.store.PutSave(r.Context(), pid, slot, req.Label, req.Chapter, req.Data); err != nil {
		writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleDeleteSave(w http.ResponseWriter, r *http.Request, pid uuid.UUID) {
	if !s.dbCheck(w) {
		return
	}
	slot, ok := s.slotParam(w, r)
	if !ok {
		return
	}
	if err := s.store.DeleteSave(r.Context(), pid, slot); err != nil {
		writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// ---- progress ----

func (s *Server) handleGetProgress(w http.ResponseWriter, r *http.Request, pid uuid.UUID) {
	if !s.dbCheck(w) {
		return
	}
	data, err := s.store.GetProgress(r.Context(), pid)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
		return
	}
	writeRaw(w, http.StatusOK, data)
}

func (s *Server) handlePutProgress(w http.ResponseWriter, r *http.Request, pid uuid.UUID) {
	if !s.dbCheck(w) {
		return
	}
	body, err := readJSONBody(r, s.maxBody())
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad_json", err.Error())
		return
	}
	if err := s.store.PutProgress(r.Context(), pid, body); err != nil {
		writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// ---- collection & endings ----

func (s *Server) handleListCollection(w http.ResponseWriter, r *http.Request, pid uuid.UUID) {
	s.listUnlock(w, r, pid, s.store.ListCollection)
}

func (s *Server) handleUnlockCollection(w http.ResponseWriter, r *http.Request, pid uuid.UUID) {
	if !s.dbCheck(w) {
		return
	}
	id := r.PathValue("item")
	if err := s.store.UnlockCollection(r.Context(), pid, id); err != nil {
		writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "item": id})
}

func (s *Server) handleListEndings(w http.ResponseWriter, r *http.Request, pid uuid.UUID) {
	s.listUnlock(w, r, pid, s.store.ListEndings)
}

func (s *Server) handleUnlockEnding(w http.ResponseWriter, r *http.Request, pid uuid.UUID) {
	if !s.dbCheck(w) {
		return
	}
	id := r.PathValue("ending")
	if err := s.store.UnlockEnding(r.Context(), pid, id); err != nil {
		writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "ending": id})
}

func (s *Server) listUnlock(w http.ResponseWriter, r *http.Request, pid uuid.UUID, fn func(context.Context, uuid.UUID) ([]string, error)) {
	if !s.dbCheck(w) {
		return
	}
	ids, err := fn(r.Context(), pid)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "db_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, ids)
}

// ---- small helpers ----

// slotParam reads {slot}: 0 (the autosave) up to the configured slot count, less one.
func (s *Server) slotParam(w http.ResponseWriter, r *http.Request) (int, bool) {
	slots := s.live.Current().Int("saves.slots")
	n, err := strconv.Atoi(r.PathValue("slot"))
	if err != nil || n < 0 || n >= slots {
		writeErr(w, http.StatusBadRequest, "bad_slot", fmt.Sprintf("slot must be 0..%d", slots-1))
		return 0, false
	}
	return n, true
}

func readJSONBody(r *http.Request, limit int64) (json.RawMessage, error) {
	b, err := io.ReadAll(io.LimitReader(r.Body, limit))
	if err != nil {
		return nil, err
	}
	if !json.Valid(b) {
		return nil, errInvalidJSON
	}
	return json.RawMessage(b), nil
}

var errInvalidJSON = &jsonErr{"invalid json"}

type jsonErr struct{ s string }

func (e *jsonErr) Error() string { return e.s }
