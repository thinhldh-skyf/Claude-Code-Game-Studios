package gameconfig

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// A small config that passes every rule: one of each type and one cross rule.
const fixture = `
groups:
  - id: hints
    label: Hints
    settings:
      - {key: start, type: int, default: 4, min: 0, max: 20, scope: client, description: d}
      - {key: cap, type: int, default: 6, min: 1, max: 20, scope: client, description: d}
      - {key: bodyKB, type: int, default: 1024, min: 64, max: 8192, scope: server, description: d}
  - id: look
    label: Look
    settings:
      - {key: scale, type: number, default: 1, min: 0.5, max: 2, scope: both, description: d}
      - {key: calm, type: bool, default: false, scope: client, description: d}
      - {key: palette, type: enum, default: none, options: [none, protan], scope: client, description: d}
rules:
  - hints.start <= hints.cap
`

func parse(t *testing.T, src string) *Schema {
	t.Helper()
	s, err := Parse([]byte(src))
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func raw(v string) json.RawMessage { return json.RawMessage(v) }

func TestShippedConfigFollowsItsOwnRules(t *testing.T) {
	s, err := Load("../../../config/game.yaml")
	if err != nil {
		t.Fatal(err)
	}
	// The server reads these two itself; a rename in the YAML must fail here, not at runtime.
	v := s.Defaults()
	if v.Int("saves.slots") < 2 || v.Int("saves.maxBodyKB") < 64 {
		t.Fatalf("saves defaults look wrong: %v %v", v["saves.slots"], v["saves.maxBodyKB"])
	}
}

// The game reads its settings as tuning.<group>.<key> (web/src/engine/types.ts Tuning).
// Each one must be a client or both setting here, or the game reads undefined.
func TestEverySettingTheGameReadsIsSentToIt(t *testing.T) {
	s, err := Load("../../../config/game.yaml")
	if err != nil {
		t.Fatal(err)
	}
	read := regexp.MustCompile(`\btuning\.(\w+)\.(\w+)`)
	seen := 0
	err = filepath.WalkDir("../../../web/src", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(p, ".ts") {
			return err
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		for _, m := range read.FindAllStringSubmatch(string(b), -1) {
			seen++
			st, ok := s.Setting(m[1] + "." + m[2])
			if !ok {
				t.Errorf("%s reads tuning.%s.%s, which config/game.yaml does not define", p, m[1], m[2])
			} else if st.Scope == "server" {
				t.Errorf("%s reads tuning.%s.%s, which is server-only and never sent", p, m[1], m[2])
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if seen < 10 {
		t.Fatalf("found only %d tuning reads in web/src; did the pattern change?", seen)
	}
}

func TestParseRejectsAConfigThatBreaksItsOwnRules(t *testing.T) {
	cases := map[string]struct{ from, to, want string }{
		"default above max":  {"default: 6, min: 1, max: 20", "default: 26, min: 1, max: 20", "hints.cap: default 26: above the maximum 20"},
		"unknown type":       {"key: calm, type: bool", "key: calm, type: boolean", `look.calm: unknown type "boolean"`},
		"enum default":       {"default: none, options", "default: mono, options", `"mono" is not one of none, protan`},
		"bad scope":          {"scope: server", "scope: backend", `scope "backend"`},
		"rule on no setting": {"hints.start <= hints.cap", "hints.start <= hints.max", "hints.max is not a setting"},
		"defaults break rule": {"default: 4, min: 0", "default: 9, min: 0",
			"defaults break rule hints.start <= hints.cap"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			src := strings.Replace(fixture, c.from, c.to, 1)
			if src == fixture {
				t.Fatalf("fixture has no %q", c.from)
			}
			_, err := Parse([]byte(src))
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Fatalf("want error containing %q, got %v", c.want, err)
			}
		})
	}
}

func TestMergeAppliesValidOverridesAndSkipsTheRest(t *testing.T) {
	s := parse(t, fixture)
	v, skipped := s.Merge(map[string]json.RawMessage{
		"hints.cap":    raw(`10`),
		"look.scale":   raw(`1.25`),
		"look.calm":    raw(`true`),
		"look.palette": raw(`"protan"`),
		"hints.start":  raw(`2.5`),   // not whole
		"hints.bodyKB": raw(`99999`), // above max
		"hints.gone":   raw(`1`),     // no such setting
	})
	want := Values{"hints.start": int64(4), "hints.cap": int64(10), "hints.bodyKB": int64(1024),
		"look.scale": 1.25, "look.calm": true, "look.palette": "protan"}
	for k, w := range want {
		if v[k] != w {
			t.Errorf("%s = %#v, want %#v", k, v[k], w)
		}
	}
	if len(skipped) != 3 {
		t.Fatalf("want 3 skipped overrides, got %v", skipped)
	}
}

func TestMergeDropsAnOverrideThatBreaksARule(t *testing.T) {
	s := parse(t, fixture)
	// cap 3 is in range but below the default start of 4.
	v, skipped := s.Merge(map[string]json.RawMessage{"hints.cap": raw(`3`)})
	if v["hints.cap"] != int64(6) {
		t.Fatalf("cap = %v, want the default 6", v["hints.cap"])
	}
	if len(skipped) != 1 || !strings.Contains(skipped[0].Error(), "breaks rule hints.start <= hints.cap") {
		t.Fatalf("skipped = %v", skipped)
	}
}

func TestCheckWithRefusesAValueThatBreaksARule(t *testing.T) {
	s := parse(t, fixture)
	if _, err := s.CheckWith(s.Defaults(), "hints.cap", raw(`3`)); err == nil || !strings.Contains(err.Error(), "breaks rule") {
		t.Fatalf("want a rule error, got %v", err)
	}
	if v, err := s.CheckWith(s.Defaults(), "hints.cap", raw(`4`)); err != nil || v != int64(4) {
		t.Fatalf("cap 4 = %v, %v", v, err)
	}
}

func TestNestedSendsTheGameOnlyClientSettings(t *testing.T) {
	s := parse(t, fixture)
	got := s.Nested(s.Defaults(), "client")
	if _, ok := got["hints"]["bodyKB"]; ok {
		t.Fatal("a server-only setting was sent to the client")
	}
	if got["hints"]["cap"] != int64(6) || got["look"]["scale"] != 1.0 {
		t.Fatalf("client values = %v", got)
	}
}

func TestLiveKeepsItsValuesWhenTheDatabaseIsDown(t *testing.T) {
	s := parse(t, fixture)
	down := false
	l := NewLive(s, func(context.Context) (map[string]json.RawMessage, error) {
		if down {
			return nil, errors.New("db down")
		}
		return map[string]json.RawMessage{"hints.cap": raw(`12`)}, nil
	})
	l.Refresh(context.Background())
	down = true
	l.Refresh(context.Background())
	if got := l.Current().Int("hints.cap"); got != 12 {
		t.Fatalf("cap = %d, want the last read override 12", got)
	}
}
