package adminauth

import (
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
)

func TestRolesRankViewerBelowAdmin(t *testing.T) {
	cases := []struct {
		role, want string
		ok         bool
	}{
		{RoleAdmin, RoleAdmin, true}, {RoleAdmin, RoleViewer, true},
		{RoleViewer, RoleViewer, true}, {RoleViewer, RoleAdmin, false},
		{"", RoleViewer, false}, {"root", RoleViewer, false},
	}
	for _, c := range cases {
		if got := Allows(c.role, c.want); got != c.ok {
			t.Errorf("Allows(%q, %q) = %v, want %v", c.role, c.want, got, c.ok)
		}
	}
}

func TestUsernameShape(t *testing.T) {
	for u, ok := range map[string]bool{"thinh": true, "a.b-c_1": true, "ab": false, "Thinh": false, "_x1": false, "has space": false, strings.Repeat("a", 33): false} {
		if got := CheckUsername(u) == nil; got != ok {
			t.Errorf("CheckUsername(%q) ok = %v, want %v", u, got, ok)
		}
	}
}

func TestPasswordPolicy(t *testing.T) {
	cases := map[string]string{
		"short":                   "at least 12",
		"aaaaaaaaaaaaaaa":         "one character repeated",
		"Thinh-admin1":            "",
		"thinh-admin1":            "",
		strings.Repeat("ab", 40):  "at most 72 bytes",
		"correct horse battery 9": "",
	}
	for pw, want := range cases {
		err := CheckPassword(pw, "thinh", 12)
		if (want == "") != (err == nil) || (err != nil && !strings.Contains(err.Error(), want)) {
			t.Errorf("CheckPassword(%q) = %v, want %q", pw, err, want)
		}
	}
	if err := CheckPassword("thinh-admin1", "THINH-ADMIN1", 12); err == nil {
		t.Error("the username as password must be refused, whatever its case")
	}
}

func TestHashMatchesOnlyTheRightPassword(t *testing.T) {
	h, err := Hash("correct horse battery 9", bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	if !Matches(h, "correct horse battery 9") || Matches(h, "correct horse battery 8") {
		t.Fatal("hash must match its password and nothing else")
	}
	if Matches("", "") {
		t.Fatal("no account (empty hash) must never match")
	}
}

func TestTokensAreLongAndDifferent(t *testing.T) {
	a, _ := NewToken()
	b, _ := NewToken()
	if len(a) < 43 || a == b {
		t.Fatalf("tokens %q %q", a, b)
	}
}

func TestLockoutLocksAfterMaxFailuresAndUnlocksLater(t *testing.T) {
	l := NewLockout()
	t0 := time.Date(2026, 12, 4, 9, 0, 0, 0, time.UTC)
	for i := 0; i < 2; i++ {
		l.Fail("user:a", t0, 3, 15*time.Minute)
	}
	if !l.LockedUntil("user:a", t0).IsZero() {
		t.Fatal("2 of 3 failures must not lock")
	}
	l.Fail("user:a", t0, 3, 15*time.Minute)
	if got := l.LockedUntil("user:a", t0.Add(time.Minute)); !got.Equal(t0.Add(15 * time.Minute)) {
		t.Fatalf("3rd failure: locked until %v", got)
	}
	if !l.LockedUntil("user:b", t0).IsZero() {
		t.Fatal("another key is not locked")
	}
	if !l.LockedUntil("user:a", t0.Add(16*time.Minute)).IsZero() {
		t.Fatal("the lock must run out")
	}
	l.Fail("user:a", t0.Add(16*time.Minute), 3, 15*time.Minute)
	if !l.LockedUntil("user:a", t0.Add(16*time.Minute)).IsZero() {
		t.Fatal("after a lock runs out the count starts again")
	}
	l.Fail("user:c", t0, 3, time.Minute)
	l.Clear("user:c")
	l.Fail("user:c", t0, 3, time.Minute)
	l.Fail("user:c", t0, 3, time.Minute)
	if !l.LockedUntil("user:c", t0).IsZero() {
		t.Fatal("Clear must forget earlier failures")
	}
}
