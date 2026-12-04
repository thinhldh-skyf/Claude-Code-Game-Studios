package httpserver

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestARangeOfDatesIsReadInTheAdminsTimeZoneAndIncludesTheLastDay(t *testing.T) {
	s := testServer(t, nil)
	r := httptest.NewRequest(http.MethodGet, "/x?from=2026-01-10&to=2026-01-10&tz=Asia/Ho_Chi_Minh", nil)
	rg, tz, err := s.rangeParams(r)
	if err != nil {
		t.Fatal(err)
	}
	if tz != "Asia/Ho_Chi_Minh" || !rg.From.Equal(time.Date(2026, 1, 9, 17, 0, 0, 0, time.UTC)) || !rg.To.Equal(time.Date(2026, 1, 10, 17, 0, 0, 0, time.UTC)) {
		t.Fatalf("range = %v .. %v (%s), want the whole 10th in Vietnam", rg.From, rg.To, tz)
	}
	rg, _, err = s.rangeParams(httptest.NewRequest(http.MethodGet, "/x?from=2026-01-10T10:00:00Z", nil))
	if err != nil || !rg.From.Equal(time.Date(2026, 1, 10, 10, 0, 0, 0, time.UTC)) || time.Since(rg.To) > time.Minute {
		t.Fatalf("from only: %v .. %v %v (to = now)", rg.From, rg.To, err)
	}
}

func TestTheDefaultRangeAndPageSizeComeFromTheConfig(t *testing.T) {
	s := testServer(t, map[string]json.RawMessage{"dashboard.defaultRangeDays": json.RawMessage(`3`), "dashboard.pageSize": json.RawMessage(`7`)})
	rg, _, err := s.rangeParams(httptest.NewRequest(http.MethodGet, "/x", nil))
	if err != nil || rg.To.Sub(rg.From) != 3*24*time.Hour {
		t.Fatalf("default range = %v, %v", rg.To.Sub(rg.From), err)
	}
	if limit, offset, err := s.pageParams(httptest.NewRequest(http.MethodGet, "/x", nil)); limit != 7 || offset != 0 || err != nil {
		t.Fatalf("default page = %d %d %v", limit, offset, err)
	}
}
