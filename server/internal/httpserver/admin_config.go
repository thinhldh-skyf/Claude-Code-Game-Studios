package httpserver

// The admin's game settings page (config/game.yaml defaults + database overrides), the
// audit log, and admin account management. Every change is checked against the YAML's
// own rules and written to the audit log.

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"time"

	"github.com/hinhnhan/server/internal/adminauth"
	"github.com/hinhnhan/server/internal/gameconfig"
	"github.com/hinhnhan/server/internal/store"
)

// settingView is one setting as the settings page shows it: its YAML definition, the
// value the game uses now, and the override behind that value, if any.
type settingView struct {
	gameconfig.Setting
	Full     string             `json:"full"`
	Value    any                `json:"value"`
	Override *store.OverrideRow `json:"override,omitempty"`
}

type groupView struct {
	ID       string        `json:"id"`
	Label    string        `json:"label"`
	Settings []settingView `json:"settings"`
}

// handleAdminConfig lists every setting with its value and override, the rules, and
// any stored override the server is ignoring (and why).
func (s *Server) handleAdminConfig(w http.ResponseWriter, r *http.Request, _ adminCtx) {
	rows, err := s.store.ConfigOverrideRows(r.Context())
	if err != nil {
		dbFail(w, r, err)
		return
	}
	raw := map[string]json.RawMessage{}
	for k, o := range rows {
		raw[k] = o.Value
	}
	schema := s.live.Schema
	v, skipped := schema.Merge(raw)
	ignored := []string{}
	for _, e := range skipped {
		ignored = append(ignored, e.Error())
	}
	groups := []groupView{}
	for _, g := range schema.Groups {
		gv := groupView{ID: g.ID, Label: g.Label, Settings: []settingView{}}
		for _, st := range g.Settings {
			full := g.ID + "." + st.Key
			def, _ := schema.Setting(full)
			sv := settingView{Setting: *def, Full: full, Value: v[full]}
			if o, ok := rows[full]; ok {
				o := o
				sv.Override = &o
			}
			gv.Settings = append(gv.Settings, sv)
		}
		groups = append(groups, gv)
	}
	writeJSON(w, http.StatusOK, map[string]any{"groups": groups, "rules": schema.Rules, "ignored": ignored})
}

// configKey reads the {key} path value and finds its setting, or writes a 404.
func (s *Server) configKey(w http.ResponseWriter, r *http.Request) (string, *gameconfig.Setting, bool) {
	key := r.PathValue("key")
	st, ok := s.live.Schema.Setting(key)
	if !ok {
		writeErr(w, http.StatusNotFound, "no_setting", strconv.Quote(key)+" is not a setting in config/game.yaml")
		return "", nil, false
	}
	return key, st, true
}

// handleAdminConfigSet overrides one setting: body {"value": …}. The value is checked
// against the setting (type, range, options) and against the rules with every other
// setting at its current value; 400 says which check failed.
func (s *Server) handleAdminConfigSet(w http.ResponseWriter, r *http.Request, a adminCtx) {
	key, _, ok := s.configKey(w, r)
	if !ok {
		return
	}
	var req struct {
		Value json.RawMessage `json:"value"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4<<10)).Decode(&req); err != nil || len(req.Value) == 0 {
		writeErr(w, http.StatusBadRequest, "bad_json", `expected {"value": …}`)
		return
	}
	// Check against what is stored now, not what this instance last read.
	s.live.Refresh(r.Context())
	cur := s.live.Current()
	v, err := s.live.Schema.CheckWith(cur, key, req.Value)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad_value", key+": "+err.Error())
		return
	}
	norm, _ := json.Marshal(v)
	if err := s.store.SetConfigOverride(r.Context(), key, norm, a.Username); err != nil {
		dbFail(w, r, err)
		return
	}
	s.live.Refresh(r.Context())
	s.audit(r.Context(), a, "config_set", key, map[string]any{"value": cur[key]}, map[string]any{"value": v})
	writeJSON(w, http.StatusOK, map[string]any{"key": key, "value": v})
}

// handleAdminConfigReset removes a setting's override, so its YAML default applies.
// 409 if the default would break a rule with another setting's current override.
func (s *Server) handleAdminConfigReset(w http.ResponseWriter, r *http.Request, a adminCtx) {
	key, st, ok := s.configKey(w, r)
	if !ok {
		return
	}
	s.live.Refresh(r.Context())
	cur := s.live.Current()
	def, _ := json.Marshal(st.Default)
	if _, err := s.live.Schema.CheckWith(cur, key, def); err != nil {
		writeErr(w, http.StatusConflict, "breaks_rule", "the default of "+key+" "+err.Error()+"; change the other setting first")
		return
	}
	had, err := s.store.DeleteConfigOverride(r.Context(), key)
	if err != nil {
		dbFail(w, r, err)
		return
	}
	s.live.Refresh(r.Context())
	if had {
		s.audit(r.Context(), a, "config_reset", key, map[string]any{"value": cur[key]}, map[string]any{"value": st.Default})
	}
	writeJSON(w, http.StatusOK, map[string]any{"key": key, "value": st.Default})
}

// handleAdminAudit pages the audit log, newest first: ?limit, ?before (an entry id).
func (s *Server) handleAdminAudit(w http.ResponseWriter, r *http.Request, _ adminCtx) {
	limit, _, err := s.pageParams(r)
	if err != nil {
		bad(w, err)
		return
	}
	var before int64
	if raw := r.URL.Query().Get("before"); raw != "" {
		if before, err = strconv.ParseInt(raw, 10, 64); err != nil || before < 1 {
			bad(w, errors.New("before must be an audit entry id"))
			return
		}
	}
	rows, err := s.store.AuditLog(r.Context(), limit, before)
	if err != nil {
		dbFail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, rows)
}

// ---- admin accounts ----

func (s *Server) handleAdminAdmins(w http.ResponseWriter, r *http.Request, _ adminCtx) {
	list, err := s.store.ListAdmins(r.Context())
	if err != nil {
		dbFail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func validRole(role string) bool { return role == adminauth.RoleAdmin || role == adminauth.RoleViewer }

// handleAdminCreateAdmin adds an account: {username, password, role}.
func (s *Server) handleAdminCreateAdmin(w http.ResponseWriter, r *http.Request, a adminCtx) {
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
		Role     string `json:"role"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4<<10)).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "bad_json", "expected {username, password, role}")
		return
	}
	v := s.live.Current()
	switch {
	case adminauth.CheckUsername(req.Username) != nil:
		writeErr(w, http.StatusBadRequest, "bad_username", adminauth.ErrUsername.Error())
		return
	case !validRole(req.Role):
		writeErr(w, http.StatusBadRequest, "bad_role", "role must be admin or viewer")
		return
	}
	if err := adminauth.CheckPassword(req.Password, req.Username, v.Int("admin.passwordMinLength")); err != nil {
		writeErr(w, http.StatusBadRequest, "weak_password", err.Error())
		return
	}
	hash, err := adminauth.Hash(req.Password, v.Int("admin.bcryptCost"))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal", "could not hash the password")
		return
	}
	id, err := s.store.CreateAdmin(r.Context(), req.Username, hash, req.Role)
	if errors.Is(err, store.ErrExists) {
		writeErr(w, http.StatusConflict, "exists", "an account named "+req.Username+" already exists")
		return
	}
	if err != nil {
		dbFail(w, r, err)
		return
	}
	s.audit(r.Context(), a, "admin_create", req.Username, nil, map[string]any{"role": req.Role})
	writeJSON(w, http.StatusCreated, store.Admin{ID: id, Username: req.Username, Role: req.Role, CreatedAt: time.Now()})
}

// handleAdminUpdateAdmin changes another account: {role?, disabled?, password?}. An
// admin cannot change their own role or disable themself, so there is always at least
// one admin who can sign in (their own password they change at /api/admin/password).
func (s *Server) handleAdminUpdateAdmin(w http.ResponseWriter, r *http.Request, a adminCtx) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad_id", "id must be an account number")
		return
	}
	var req struct {
		Role     *string `json:"role"`
		Disabled *bool   `json:"disabled"`
		Password *string `json:"password"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4<<10)).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "bad_json", "expected {role?, disabled?, password?}")
		return
	}
	if id == a.ID && (req.Role != nil || req.Disabled != nil || req.Password != nil) {
		writeErr(w, http.StatusForbidden, "self", "you can't change your own account here; ask another admin (your password: /api/admin/password)")
		return
	}
	if req.Role != nil && !validRole(*req.Role) {
		writeErr(w, http.StatusBadRequest, "bad_role", "role must be admin or viewer")
		return
	}
	old, err := s.store.AdminByID(r.Context(), id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not_found", "no such account")
		return
	}
	if err != nil {
		dbFail(w, r, err)
		return
	}
	before := map[string]any{"role": old.Role, "disabled": old.Disabled}
	after := map[string]any{}
	if req.Password != nil {
		v := s.live.Current()
		if err := adminauth.CheckPassword(*req.Password, old.Username, v.Int("admin.passwordMinLength")); err != nil {
			writeErr(w, http.StatusBadRequest, "weak_password", err.Error())
			return
		}
		hash, err := adminauth.Hash(*req.Password, v.Int("admin.bcryptCost"))
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "internal", "could not hash the password")
			return
		}
		if err := s.store.SetAdminPassword(r.Context(), id, hash); err != nil {
			dbFail(w, r, err)
			return
		}
		after["password"] = "changed" // never the password itself
	}
	if req.Role != nil || req.Disabled != nil {
		if err := s.store.UpdateAdmin(r.Context(), id, req.Role, req.Disabled); err != nil {
			dbFail(w, r, err)
			return
		}
	}
	if req.Role != nil {
		after["role"] = *req.Role
	}
	if req.Disabled != nil {
		after["disabled"] = *req.Disabled
	}
	s.audit(r.Context(), a, "admin_update", old.Username, before, after)
	now, err := s.store.AdminByID(r.Context(), id)
	if err != nil {
		dbFail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, now)
}
