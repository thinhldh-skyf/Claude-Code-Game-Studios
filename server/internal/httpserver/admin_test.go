package httpserver

// Admin sign-in through the real router and a real Postgres (skipped without
// HN_TEST_DATABASE_URL; see internal/store/storetest).

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/hinhnhan/server/internal/adminauth"
	"github.com/hinhnhan/server/internal/cache"
	"github.com/hinhnhan/server/internal/config"
	"github.com/hinhnhan/server/internal/gameconfig"
	"github.com/hinhnhan/server/internal/store"
	"github.com/hinhnhan/server/internal/store/storetest"
)

const adminPW = "correct horse battery 9"

type adminRig struct {
	t  *testing.T
	s  *Server
	st *store.Store
	h  http.Handler
}

func newAdminRig(t *testing.T, overrides map[string]json.RawMessage) *adminRig {
	t.Helper()
	st := storetest.Open(t)
	schema, err := gameconfig.Load("../../../config/game.yaml")
	if err != nil {
		t.Fatal(err)
	}
	// Fixed overrides when given; otherwise the database's, as the real server reads them.
	src := st.ConfigOverrides
	if overrides != nil {
		src = func(context.Context) (map[string]json.RawMessage, error) { return overrides, nil }
	}
	live := gameconfig.NewLive(schema, src)
	live.Refresh(context.Background())
	if err := BootstrapAdmin(context.Background(), st, "thinh", adminPW, 12, 10); err != nil {
		t.Fatal(err)
	}
	s := New(config.Config{ContentDir: t.TempDir(), WebDist: t.TempDir()}, st, cache.NewMemory(), live)
	return &adminRig{t: t, s: s, st: st, h: s.Handler()}
}

// do sends a request; header adds X-HN-Admin: 1; cookie is the hn_admin token.
func (a *adminRig) do(method, path, body, cookie string, header bool) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.RemoteAddr = "203.0.113.7:5555"
	if header {
		r.Header.Set(adminHeader, "1")
	}
	if cookie != "" {
		r.AddCookie(&http.Cookie{Name: adminCookie, Value: cookie})
	}
	rec := httptest.NewRecorder()
	a.h.ServeHTTP(rec, r)
	return rec
}

func (a *adminRig) login(user, pw string) (int, string) {
	rec := a.do(http.MethodPost, "/api/admin/login", `{"username":"`+user+`","password":"`+pw+`"}`, "", true)
	for _, c := range rec.Result().Cookies() {
		if c.Name == adminCookie {
			if !c.HttpOnly || c.SameSite != http.SameSiteStrictMode {
				a.t.Errorf("admin cookie must be HttpOnly and SameSite=Strict: %+v", c)
			}
			return rec.Code, c.Value
		}
	}
	return rec.Code, ""
}

func (a *adminRig) auditActions() []string {
	log, err := a.st.AuditLog(context.Background(), 50, 0)
	if err != nil {
		a.t.Fatal(err)
	}
	out := []string{}
	for i := len(log) - 1; i >= 0; i-- {
		out = append(out, log[i].Action)
	}
	return out
}

func TestAdminSignInOutAndWhoAmI(t *testing.T) {
	a := newAdminRig(t, nil)
	if code, _ := a.login("thinh", "wrong password here"); code != http.StatusUnauthorized {
		t.Fatalf("wrong password: %d", code)
	}
	if code, _ := a.login("nobody", adminPW); code != http.StatusUnauthorized {
		t.Fatalf("unknown user: %d (must look the same as a wrong password)", code)
	}
	if rec := a.do(http.MethodPost, "/api/admin/login", `{"username":"thinh","password":"`+adminPW+`"}`, "", false); rec.Code != http.StatusForbidden {
		t.Fatalf("sign-in without the admin header: %d, want 403", rec.Code)
	}
	code, tok := a.login("Thinh ", adminPW) // case and spaces in the name are forgiven
	if code != http.StatusOK || tok == "" {
		t.Fatalf("sign-in: %d token %q", code, tok)
	}
	if rec := a.do(http.MethodGet, "/api/admin/me", "", tok, false); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"role":"admin"`) {
		t.Fatalf("me: %d %s", rec.Code, rec.Body)
	}
	if rec := a.do(http.MethodGet, "/api/admin/me", "", "", false); rec.Code != http.StatusUnauthorized {
		t.Fatalf("me without a cookie: %d", rec.Code)
	}
	if rec := a.do(http.MethodPost, "/api/admin/logout", "", tok, false); rec.Code != http.StatusForbidden {
		t.Fatalf("logout without the header: %d, want 403", rec.Code)
	}
	if rec := a.do(http.MethodPost, "/api/admin/logout", "", tok, true); rec.Code != http.StatusNoContent {
		t.Fatalf("logout: %d", rec.Code)
	}
	if rec := a.do(http.MethodGet, "/api/admin/me", "", tok, false); rec.Code != http.StatusUnauthorized {
		t.Fatalf("me after logout: %d", rec.Code)
	}
	want := "bootstrap login_failed login_failed login logout"
	if got := strings.Join(a.auditActions(), " "); got != want {
		t.Fatalf("audit = %q, want %q", got, want)
	}
}

func TestTooManyWrongPasswordsLockTheAccount(t *testing.T) {
	a := newAdminRig(t, map[string]json.RawMessage{"admin.loginMaxFailures": json.RawMessage(`2`)})
	a.login("thinh", "wrong password one")
	a.login("thinh", "wrong password two")
	rec := a.do(http.MethodPost, "/api/admin/login", `{"username":"thinh","password":"`+adminPW+`"}`, "", true)
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("right password while locked: %d (Retry-After %q), want 429", rec.Code, rec.Header().Get("Retry-After"))
	}
}

func TestChangingThePasswordChecksTheOldOneAndThePolicy(t *testing.T) {
	a := newAdminRig(t, nil)
	_, tok := a.login("thinh", adminPW)
	if rec := a.do(http.MethodPost, "/api/admin/password", `{"current":"nope nope nope","new":"a fresh long password 2"}`, tok, true); rec.Code != http.StatusForbidden {
		t.Fatalf("wrong current: %d", rec.Code)
	}
	if rec := a.do(http.MethodPost, "/api/admin/password", `{"current":"`+adminPW+`","new":"short"}`, tok, true); rec.Code != http.StatusBadRequest {
		t.Fatalf("weak new: %d", rec.Code)
	}
	if rec := a.do(http.MethodPost, "/api/admin/password", `{"current":"`+adminPW+`","new":"a fresh long password 2"}`, tok, true); rec.Code != http.StatusNoContent {
		t.Fatalf("change: %d %s", rec.Code, rec.Body)
	}
	if code, _ := a.login("thinh", adminPW); code != http.StatusUnauthorized {
		t.Fatalf("old password still works: %d", code)
	}
	if code, _ := a.login("thinh", "a fresh long password 2"); code != http.StatusOK {
		t.Fatalf("new password: %d", code)
	}
}

func TestAViewerCannotUseAnAdminOnlyRouteAndADisabledAdminIsOut(t *testing.T) {
	a := newAdminRig(t, nil)
	hash, _ := adminauth.Hash("viewer password 12", 10)
	if _, err := a.st.CreateAdmin(context.Background(), "watcher", hash, adminauth.RoleViewer); err != nil {
		t.Fatal(err)
	}
	_, tok := a.login("watcher", "viewer password 12")
	adminOnly := a.s.withAdmin(adminauth.RoleAdmin, func(w http.ResponseWriter, _ *http.Request, _ adminCtx) { w.WriteHeader(http.StatusNoContent) })
	r := httptest.NewRequest(http.MethodGet, "/x", nil)
	r.AddCookie(&http.Cookie{Name: adminCookie, Value: tok})
	rec := httptest.NewRecorder()
	adminOnly(rec, r)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("viewer on an admin-only route: %d, want 403", rec.Code)
	}
	if _, err := a.st.DB.Exec(`UPDATE admins SET disabled = true WHERE username = 'watcher'`); err != nil {
		t.Fatal(err)
	}
	if rec := a.do(http.MethodGet, "/api/admin/me", "", tok, false); rec.Code != http.StatusUnauthorized {
		t.Fatalf("disabled account's open session: %d, want 401", rec.Code)
	}
	if code, _ := a.login("watcher", "viewer password 12"); code != http.StatusUnauthorized {
		t.Fatalf("disabled account signing in: %d, want 401", code)
	}
}

func TestBootstrapMakesOnlyTheFirstAdminAndRefusesAWeakPassword(t *testing.T) {
	st := storetest.Open(t)
	ctx := context.Background()
	if err := BootstrapAdmin(ctx, st, "thinh", "short", 12, 10); err == nil {
		t.Fatal("a weak first password must stop the server")
	}
	if err := BootstrapAdmin(ctx, st, "", "", 12, 10); err != nil {
		t.Fatalf("no env: %v (want a warning only)", err)
	}
	if err := BootstrapAdmin(ctx, st, "thinh", adminPW, 12, 10); err != nil {
		t.Fatal(err)
	}
	if err := BootstrapAdmin(ctx, st, "second", "another long password 3", 12, 10); err != nil {
		t.Fatal(err)
	}
	if n, _ := st.AdminCount(ctx); n != 1 {
		t.Fatalf("%d admins, want 1: the env is ignored once an admin exists", n)
	}
}
