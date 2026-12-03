package httpserver

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func serveDir(t *testing.T, files map[string][]byte) http.Handler {
	t.Helper()
	dir := t.TempDir()
	for name, body := range files {
		if err := os.WriteFile(filepath.Join(dir, name), body, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return gzipStatic(http.FileServer(http.Dir(dir)))
}

func get(h http.Handler, path, acceptEncoding string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, path, nil)
	if acceptEncoding != "" {
		req.Header.Set("Accept-Encoding", acceptEncoding)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestGzipStatic_CompressesLargeJSONForGzipClients(t *testing.T) {
	body := []byte(`{"k":"` + strings.Repeat("hình nhân ", 400) + `"}`)
	h := serveDir(t, map[string][]byte{"c2.json": body})

	rec := get(h, "/c2.json", "gzip, br")

	if rec.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("Content-Encoding = %q, want gzip", rec.Header().Get("Content-Encoding"))
	}
	if rec.Body.Len() >= len(body) {
		t.Fatalf("compressed %d bytes, not smaller than %d", rec.Body.Len(), len(body))
	}
	zr, err := gzip.NewReader(rec.Body)
	if err != nil {
		t.Fatal(err)
	}
	got, _ := io.ReadAll(zr)
	if string(got) != string(body) {
		t.Fatal("decompressed body differs from the file")
	}
}

func TestGzipStatic_LeavesPicturesSmallFilesAndPlainClientsAlone(t *testing.T) {
	big := []byte(strings.Repeat("a", 4096))
	h := serveDir(t, map[string][]byte{
		"bg.jpg":    append([]byte("\xff\xd8\xff\xe0"), big...),
		"tiny.json": []byte(`{"a":1}`),
		"big.json":  big,
	})
	cases := []struct{ path, ae string }{
		{"/bg.jpg", "gzip"},    // already compressed
		{"/tiny.json", "gzip"}, // under the threshold
		{"/big.json", ""},      // client did not ask for gzip
	}
	for _, c := range cases {
		rec := get(h, c.path, c.ae)
		if enc := rec.Header().Get("Content-Encoding"); enc != "" {
			t.Errorf("%s (Accept-Encoding %q): Content-Encoding = %q, want none", c.path, c.ae, enc)
		}
	}
}
