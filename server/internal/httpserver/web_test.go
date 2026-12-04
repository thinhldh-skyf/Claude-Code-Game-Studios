package httpserver

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

// The three HTML entry points come from the built web directory; the admin page also
// refuses to be framed or indexed.
func TestServeWebEntryPoints(t *testing.T) {
	dist := t.TempDir()
	for name, body := range map[string]string{"index.html": "landing", "play.html": "game", "admin.html": "admin"} {
		if err := os.WriteFile(filepath.Join(dist, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	s := testServer(t, nil)
	s.cfg.WebDist = dist
	for path, want := range map[string]string{"/": "landing", "/play": "game", "/play/c2": "game", "/admin": "admin", "/admin/": "admin", "/admin.html": "admin"} {
		rec := httptest.NewRecorder()
		s.serveWeb(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code != http.StatusOK || rec.Body.String() != want {
			t.Errorf("%s: %d %q, want %q", path, rec.Code, rec.Body.String(), want)
			continue
		}
		admin := want == "admin"
		if got := rec.Header().Get("X-Frame-Options") == "DENY"; got != admin {
			t.Errorf("%s: X-Frame-Options DENY = %v, want %v", path, got, admin)
		}
		if admin && (rec.Header().Get("Content-Security-Policy") != "frame-ancestors 'none'" || rec.Header().Get("X-Robots-Tag") == "" || rec.Header().Get("Cache-Control") != "no-cache") {
			t.Errorf("%s: headers %v", path, rec.Header())
		}
	}
}
