// Package storetest opens a store on a throw-away Postgres schema for tests in other
// packages. The tests run only when HN_TEST_DATABASE_URL is set (CI sets it); the
// schema is dropped when the test ends, so a developer's own database can be used.
package storetest

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"os"
	"testing"
	"time"

	"github.com/hinhnhan/server/internal/store"
)

// Open returns a migrated store in a fresh schema, or skips the test.
func Open(t *testing.T) *store.Store {
	t.Helper()
	dsn := os.Getenv("HN_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("HN_TEST_DATABASE_URL not set")
	}
	admin, err := sql.Open("postgres", dsn)
	if err != nil {
		t.Fatal(err)
	}
	schema := fmt.Sprintf("hn_test_%d", time.Now().UnixNano())
	if _, err := admin.Exec(`CREATE SCHEMA ` + schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = admin.Exec(`DROP SCHEMA ` + schema + ` CASCADE`)
		_ = admin.Close()
	})
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	s := store.Open(context.Background(), u.String(), true)
	if !s.Healthy() {
		t.Fatal("test database unreachable")
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}
