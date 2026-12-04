package httpserver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/hinhnhan/server/internal/adminauth"
	"github.com/hinhnhan/server/internal/store"
)

// Admin sign-in. An admin session is a random token in the hn_admin cookie (HttpOnly,
// SameSite=Strict, Secure in prod) mapped to the admin's id in the cache. Every
// request that changes something must also carry the header X-HN-Admin: 1 — a page on
// another site can't add a custom header without a CORS preflight, which this server
// never grants for it, so a forged form post or link can't act as the admin.

const (
	adminCookie = "hn_admin"
	adminHeader = "X-HN-Admin"
)

func admKey(token string) string { return "adm:" + token }

// adminCtx is the signed-in admin, handed to admin handlers.
type adminCtx struct {
	ID       int64
	Username string
	Role     string
	IP       string
}

type adminHandler func(http.ResponseWriter, *http.Request, adminCtx)

func (s *Server) adminTTL() time.Duration {
	return time.Duration(s.live.Current().Int("admin.sessionHours")) * time.Hour
}

// clientIP is the connection's address. Behind a reverse proxy this is the proxy;
// the lockout still works per account, which is the one that matters.
func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// withAdmin lets a request through only from a signed-in admin with at least the given
// role; non-GET requests also need the X-HN-Admin header. The session slides: each
// request extends it by admin.sessionHours.
func (s *Server) withAdmin(want string, h adminHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.dbCheck(w) {
			return
		}
		if r.Method != http.MethodGet && r.Header.Get(adminHeader) != "1" {
			writeErr(w, http.StatusForbidden, "missing_header", "admin requests that change something need "+adminHeader+": 1")
			return
		}
		c, err := r.Cookie(adminCookie)
		if err != nil || c.Value == "" {
			writeErr(w, http.StatusUnauthorized, "not_signed_in", "sign in at /admin")
			return
		}
		v, err := s.cache.Get(r.Context(), admKey(c.Value))
		id, perr := strconv.ParseInt(v, 10, 64)
		if err != nil || perr != nil {
			writeErr(w, http.StatusUnauthorized, "not_signed_in", "session expired; sign in again")
			return
		}
		a, err := s.store.AdminByID(r.Context(), id)
		if err != nil || a.Disabled {
			_ = s.cache.Del(r.Context(), admKey(c.Value))
			writeErr(w, http.StatusUnauthorized, "not_signed_in", "account unavailable")
			return
		}
		if !adminauth.Allows(a.Role, want) {
			writeErr(w, http.StatusForbidden, "role", "your role ("+a.Role+") can't do this")
			return
		}
		_ = s.cache.Set(r.Context(), admKey(c.Value), v, s.adminTTL())
		h(w, r, adminCtx{ID: a.ID, Username: a.Username, Role: a.Role, IP: clientIP(r)})
	}
}

// audit writes one audit-log line; a failure to write it is logged, never hidden.
func (s *Server) audit(ctx context.Context, a adminCtx, action, target string, before, after any) {
	e := store.AuditEntry{AdminName: a.Username, Action: action, Target: target, IP: a.IP}
	if a.ID != 0 {
		e.AdminID = &a.ID
	}
	if before != nil {
		e.Before, _ = json.Marshal(before)
	}
	if after != nil {
		e.After, _ = json.Marshal(after)
	}
	if err := s.store.Audit(ctx, e); err != nil {
		slog.Error("audit write failed", "action", action, "admin", a.Username, "err", err)
	}
}

type loginReq struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

// handleAdminLogin: 200 {username, role} and the cookie; 401 for any wrong username or
// password alike; 429 while the account or the address is locked out.
func (s *Server) handleAdminLogin(w http.ResponseWriter, r *http.Request) {
	if !s.dbCheck(w) {
		return
	}
	if r.Header.Get(adminHeader) != "1" {
		writeErr(w, http.StatusForbidden, "missing_header", "sign-in needs "+adminHeader+": 1")
		return
	}
	var req loginReq
	if err := json.NewDecoder(io.LimitReader(r.Body, 4<<10)).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "bad_json", "expected {username, password}")
		return
	}
	v := s.live.Current()
	now := time.Now()
	ip := clientIP(r)
	user := strings.ToLower(strings.TrimSpace(req.Username))
	keys := []string{"ip:" + ip, "user:" + user}
	for _, k := range keys {
		if until := s.lockout.LockedUntil(k, now); !until.IsZero() {
			w.Header().Set("Retry-After", strconv.Itoa(int(until.Sub(now).Seconds())+1))
			writeErr(w, http.StatusTooManyRequests, "locked", "too many wrong passwords; try again later")
			return
		}
	}
	a, err := s.store.AdminByName(r.Context(), user)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusInternalServerError, "db_error", "could not check the account")
		return
	}
	hash := a.PasswordHash
	if a.Disabled {
		hash = ""
	}
	if !adminauth.Matches(hash, req.Password) {
		for _, k := range keys {
			s.lockout.Fail(k, now, v.Int("admin.loginMaxFailures"), time.Duration(v.Int("admin.loginLockMinutes"))*time.Minute)
		}
		s.audit(r.Context(), adminCtx{Username: user, IP: ip}, "login_failed", user, nil, nil)
		writeErr(w, http.StatusUnauthorized, "bad_credentials", "wrong username or password")
		return
	}
	for _, k := range keys {
		s.lockout.Clear(k)
	}
	token, err := adminauth.NewToken()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal", "could not start a session")
		return
	}
	if err := s.cache.Set(r.Context(), admKey(token), strconv.FormatInt(a.ID, 10), s.adminTTL()); err != nil {
		writeErr(w, http.StatusInternalServerError, "internal", "could not start a session")
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name: adminCookie, Value: token, Path: "/", HttpOnly: true,
		SameSite: http.SameSiteStrictMode, Secure: s.cfg.IsProd(),
	})
	_ = s.store.TouchAdminLogin(r.Context(), a.ID)
	s.audit(r.Context(), adminCtx{ID: a.ID, Username: a.Username, IP: ip}, "login", "", nil, nil)
	writeJSON(w, http.StatusOK, map[string]string{"username": a.Username, "role": a.Role})
}

func (s *Server) handleAdminLogout(w http.ResponseWriter, r *http.Request, a adminCtx) {
	if c, err := r.Cookie(adminCookie); err == nil {
		_ = s.cache.Del(r.Context(), admKey(c.Value))
	}
	http.SetCookie(w, &http.Cookie{Name: adminCookie, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, SameSite: http.SameSiteStrictMode, Secure: s.cfg.IsProd()})
	s.audit(r.Context(), a, "logout", "", nil, nil)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminMe(w http.ResponseWriter, r *http.Request, a adminCtx) {
	writeJSON(w, http.StatusOK, map[string]string{"username": a.Username, "role": a.Role})
}

type passwordReq struct {
	Current string `json:"current"`
	New     string `json:"new"`
}

// handleAdminPassword changes the signed-in admin's own password.
func (s *Server) handleAdminPassword(w http.ResponseWriter, r *http.Request, a adminCtx) {
	var req passwordReq
	if err := json.NewDecoder(io.LimitReader(r.Body, 4<<10)).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "bad_json", "expected {current, new}")
		return
	}
	acc, err := s.store.AdminByID(r.Context(), a.ID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "db_error", "could not read the account")
		return
	}
	if !adminauth.Matches(acc.PasswordHash, req.Current) {
		s.audit(r.Context(), a, "password_failed", a.Username, nil, nil)
		writeErr(w, http.StatusForbidden, "bad_credentials", "the current password is wrong")
		return
	}
	v := s.live.Current()
	if err := adminauth.CheckPassword(req.New, a.Username, v.Int("admin.passwordMinLength")); err != nil {
		writeErr(w, http.StatusBadRequest, "weak_password", err.Error())
		return
	}
	hash, err := adminauth.Hash(req.New, v.Int("admin.bcryptCost"))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal", "could not hash the password")
		return
	}
	if err := s.store.SetAdminPassword(r.Context(), a.ID, hash); err != nil {
		writeErr(w, http.StatusInternalServerError, "db_error", "could not save the password")
		return
	}
	s.audit(r.Context(), a, "password", a.Username, nil, nil)
	w.WriteHeader(http.StatusNoContent)
}

// BootstrapAdmin creates the first admin from HN_ADMIN_USER / HN_ADMIN_PASSWORD when
// there is none. It never logs the password, and does nothing once any admin exists.
func BootstrapAdmin(ctx context.Context, st *store.Store, user, password string, minLen, cost int) error {
	if !st.Healthy() {
		return nil
	}
	n, err := st.AdminCount(ctx)
	if err != nil || n > 0 {
		return err
	}
	if user == "" || password == "" {
		slog.Warn("no admin account yet: set HN_ADMIN_USER and HN_ADMIN_PASSWORD and restart to create the first one")
		return nil
	}
	user = strings.ToLower(strings.TrimSpace(user))
	if err := adminauth.CheckUsername(user); err != nil {
		return fmt.Errorf("HN_ADMIN_USER: %w", err)
	}
	if err := adminauth.CheckPassword(password, user, minLen); err != nil {
		return fmt.Errorf("HN_ADMIN_PASSWORD: %w", err)
	}
	hash, err := adminauth.Hash(password, cost)
	if err != nil {
		return err
	}
	id, err := st.CreateAdmin(ctx, user, hash, adminauth.RoleAdmin)
	if err != nil {
		return err
	}
	_ = st.Audit(ctx, store.AuditEntry{AdminID: &id, AdminName: user, Action: "bootstrap", Target: user})
	slog.Info("created the first admin account from HN_ADMIN_USER", "username", user)
	return nil
}
