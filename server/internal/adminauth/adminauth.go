// Package adminauth holds the admin sign-in rules: password hashing and policy, the
// shape of a username, session tokens, roles, and the lockout after wrong passwords.
// Pure (no database, no HTTP), so every rule is unit-tested.
package adminauth

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"golang.org/x/crypto/bcrypt"
)

// Roles, weakest first. A viewer reads the admin; an admin also changes things.
const (
	RoleViewer = "viewer"
	RoleAdmin  = "admin"
)

// Allows reports whether role may do what needs at least want.
func Allows(role, want string) bool {
	rank := map[string]int{RoleViewer: 1, RoleAdmin: 2}
	return rank[role] > 0 && rank[role] >= rank[want]
}

var usernamePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9_.\-]{2,31}$`)

// ErrUsername: 3–32 characters, lower-case letters, digits, "_", "." or "-".
var ErrUsername = errors.New("username: 3–32 lower-case letters, digits, _ . or -, starting with a letter or digit")

// CheckUsername applies the username shape.
func CheckUsername(u string) error {
	if !usernamePattern.MatchString(u) {
		return ErrUsername
	}
	return nil
}

// CheckPassword applies the password policy: at least min characters, at most 72 bytes
// (bcrypt reads no further), not the username, not one character repeated.
func CheckPassword(pw, username string, min int) error {
	switch {
	case utf8.RuneCountInString(pw) < min:
		return fmt.Errorf("password: at least %d characters", min)
	case len(pw) > 72:
		return errors.New("password: at most 72 bytes")
	case strings.EqualFold(pw, username):
		return errors.New("password: must not be the username")
	case strings.Count(pw, pw[:1]) == len(pw):
		return errors.New("password: must not be one character repeated")
	}
	return nil
}

// Hash makes a bcrypt hash at the given cost.
func Hash(pw string, cost int) (string, error) {
	b, err := bcrypt.GenerateFromPassword([]byte(pw), cost)
	return string(b), err
}

// dummyHash is compared against when the username does not exist, so a wrong
// username takes as long as a wrong password and the two can't be told apart.
var dummyHash, _ = bcrypt.GenerateFromPassword([]byte("not-a-real-password-for-timing"), bcrypt.DefaultCost)

// Matches checks a password against a stored hash; an empty hash (no such account)
// still spends the time of a real check, and never matches.
func Matches(hash, pw string) bool {
	if hash == "" {
		_ = bcrypt.CompareHashAndPassword(dummyHash, []byte(pw))
		return false
	}
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(pw)) == nil
}

// NewToken is a 256-bit random session token, URL-safe.
func NewToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// Lockout counts wrong passwords per key (an account, an address). After max failures
// the key is locked for the lock duration; a success clears it. One server instance.
type Lockout struct {
	mu   sync.Mutex
	keys map[string]*lockState
}

type lockState struct {
	fails int
	until time.Time
}

func NewLockout() *Lockout { return &Lockout{keys: map[string]*lockState{}} }

// LockedUntil returns when the key unlocks, or the zero time if it is not locked.
func (l *Lockout) LockedUntil(key string, now time.Time) time.Time {
	l.mu.Lock()
	defer l.mu.Unlock()
	if st := l.keys[key]; st != nil && now.Before(st.until) {
		return st.until
	}
	return time.Time{}
}

// Fail records a wrong password; the max-th failure locks the key.
func (l *Lockout) Fail(key string, now time.Time, max int, lock time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	st := l.keys[key]
	if st == nil || (!st.until.IsZero() && !now.Before(st.until)) {
		st = &lockState{} // first failure, or the last lock has run out
		l.keys[key] = st
	}
	st.fails++
	if st.fails >= max {
		st.until = now.Add(lock)
	}
}

// Clear forgets a key's failures (after a successful sign-in).
func (l *Lockout) Clear(key string) {
	l.mu.Lock()
	delete(l.keys, key)
	l.mu.Unlock()
}
