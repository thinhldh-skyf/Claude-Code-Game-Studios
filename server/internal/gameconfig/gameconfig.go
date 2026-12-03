// Package gameconfig holds the game's tunable settings: their defaults and rules come
// from config/game.yaml, admin overrides come from Postgres, and Merge combines the two.
// Nothing here talks to the database; the caller passes the overrides in, so every rule
// is unit-tested without one.
package gameconfig

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"sort"
	"strings"

	"gopkg.in/yaml.v3"
)

// Setting is one tunable value, as config/game.yaml describes it.
type Setting struct {
	Key         string   `yaml:"key" json:"key"`
	Type        string   `yaml:"type" json:"type"` // int | number | bool | enum
	Default     any      `yaml:"default" json:"default"`
	Min         *float64 `yaml:"min" json:"min,omitempty"`
	Max         *float64 `yaml:"max" json:"max,omitempty"`
	Step        *float64 `yaml:"step" json:"step,omitempty"`
	Options     []string `yaml:"options" json:"options,omitempty"`
	Unit        string   `yaml:"unit" json:"unit,omitempty"`
	Scope       string   `yaml:"scope" json:"scope"` // client | server | both
	Description string   `yaml:"description" json:"description"`
}

// Group is a titled set of settings; the admin shows one form section per group.
type Group struct {
	ID       string    `yaml:"id" json:"id"`
	Label    string    `yaml:"label" json:"label"`
	Settings []Setting `yaml:"settings" json:"settings"`
}

// rule is "a <= b" or "a < b" between two full keys.
type rule struct {
	text, a, b string
	strict     bool
}

// Schema is the parsed config file. Build it with Parse or Load.
type Schema struct {
	Groups []Group  `yaml:"groups" json:"groups"`
	Rules  []string `yaml:"rules" json:"rules"`
	byKey  map[string]*Setting
	rules  []rule
}

// Values maps a full key ("hints.cap") to its value: int64, float64, bool or string.
type Values map[string]any

// Load reads and parses a config file.
func Load(path string) (*Schema, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("game config: %w", err)
	}
	return Parse(b)
}

// Parse checks a config file against its own rules: known types, unique keys, each
// default valid for its setting, and the cross-setting rules holding on the defaults.
func Parse(b []byte) (*Schema, error) {
	var s Schema
	if err := yaml.Unmarshal(b, &s); err != nil {
		return nil, fmt.Errorf("game config: %w", err)
	}
	s.byKey = map[string]*Setting{}
	var problems []string
	for gi := range s.Groups {
		g := &s.Groups[gi]
		if g.ID == "" || strings.Contains(g.ID, ".") {
			problems = append(problems, fmt.Sprintf("group %d: id %q must be set and contain no dot", gi, g.ID))
			continue
		}
		for si := range g.Settings {
			st := &g.Settings[si]
			full := g.ID + "." + st.Key
			if st.Key == "" || strings.Contains(st.Key, ".") {
				problems = append(problems, fmt.Sprintf("%s: key must be set and contain no dot", full))
				continue
			}
			if _, dup := s.byKey[full]; dup {
				problems = append(problems, full+": defined twice")
				continue
			}
			switch st.Scope {
			case "client", "server", "both":
			default:
				problems = append(problems, fmt.Sprintf("%s: scope %q is not client, server or both", full, st.Scope))
			}
			switch st.Type {
			case "int", "number", "bool":
			case "enum":
				if len(st.Options) == 0 {
					problems = append(problems, full+": enum without options")
				}
			default:
				problems = append(problems, fmt.Sprintf("%s: unknown type %q", full, st.Type))
				continue
			}
			if st.Min != nil && st.Max != nil && *st.Min > *st.Max {
				problems = append(problems, full+": min is above max")
			}
			raw, _ := json.Marshal(st.Default)
			v, err := st.check(raw)
			if err != nil {
				problems = append(problems, fmt.Sprintf("%s: default %v: %v", full, st.Default, err))
				continue
			}
			st.Default = v
			s.byKey[full] = st
		}
	}
	for _, text := range s.Rules {
		r, err := parseRule(text)
		if err == nil {
			for _, k := range []string{r.a, r.b} {
				if st, ok := s.byKey[k]; !ok {
					err = fmt.Errorf("%s is not a setting", k)
				} else if st.Type != "int" && st.Type != "number" {
					err = fmt.Errorf("%s is not a number", k)
				}
			}
		}
		if err != nil {
			problems = append(problems, fmt.Sprintf("rule %q: %v", text, err))
			continue
		}
		s.rules = append(s.rules, r)
	}
	if len(problems) == 0 {
		if broken := s.broken(s.Defaults()); len(broken) > 0 {
			for _, r := range broken {
				problems = append(problems, "defaults break rule "+r.text)
			}
		}
	}
	if len(problems) > 0 {
		return nil, fmt.Errorf("game config:\n  %s", strings.Join(problems, "\n  "))
	}
	return &s, nil
}

func parseRule(text string) (rule, error) {
	f := strings.Fields(text)
	if len(f) != 3 || (f[1] != "<=" && f[1] != "<") {
		return rule{}, fmt.Errorf(`expected "<key> <= <key>" or "<key> < <key>"`)
	}
	return rule{text: text, a: f[0], b: f[2], strict: f[1] == "<"}, nil
}

// Setting returns the setting for a full key.
func (s *Schema) Setting(key string) (*Setting, bool) {
	st, ok := s.byKey[key]
	return st, ok
}

// Keys lists every full key, sorted.
func (s *Schema) Keys() []string {
	out := make([]string, 0, len(s.byKey))
	for k := range s.byKey {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// Defaults is every setting at its default value.
func (s *Schema) Defaults() Values {
	v := Values{}
	for k, st := range s.byKey {
		v[k] = st.Default
	}
	return v
}

// Check validates a value for one setting, as an override would set it, and returns
// it normalised (int64, float64, bool or string). It does not apply the cross rules;
// CheckWith does.
func (s *Schema) Check(key string, raw json.RawMessage) (any, error) {
	st, ok := s.byKey[key]
	if !ok {
		return nil, fmt.Errorf("%s is not a setting", key)
	}
	return st.check(raw)
}

// CheckWith validates a new value for key against its setting and against the rules,
// given the values everything else has now.
func (s *Schema) CheckWith(current Values, key string, raw json.RawMessage) (any, error) {
	v, err := s.Check(key, raw)
	if err != nil {
		return nil, err
	}
	next := Values{}
	for k, x := range current {
		next[k] = x
	}
	next[key] = v
	for _, r := range s.broken(next) {
		if r.a == key || r.b == key {
			return nil, fmt.Errorf("breaks rule %s", r.text)
		}
	}
	return v, nil
}

// Merge applies overrides to the defaults. An override for an unknown key, of the wrong
// type or out of range is skipped; so is one that breaks a rule. Each skipped override
// is reported, so the caller can log it — the game still gets a valid set.
func (s *Schema) Merge(overrides map[string]json.RawMessage) (Values, []error) {
	v := s.Defaults()
	var skipped []error
	keys := make([]string, 0, len(overrides))
	for k := range overrides {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	applied := map[string]bool{}
	for _, k := range keys {
		x, err := s.Check(k, overrides[k])
		if err != nil {
			skipped = append(skipped, fmt.Errorf("override %s skipped: %w", k, err))
			continue
		}
		v[k] = x
		applied[k] = true
	}
	// A broken rule drops the overrides it involves, back to their defaults, until
	// every rule holds (the defaults are known to hold them).
	for {
		broken := s.broken(v)
		if len(broken) == 0 {
			break
		}
		r := broken[0]
		dropped := false
		for _, k := range []string{r.a, r.b} {
			if applied[k] {
				v[k] = s.byKey[k].Default
				delete(applied, k)
				skipped = append(skipped, fmt.Errorf("override %s skipped: breaks rule %s", k, r.text))
				dropped = true
			}
		}
		if !dropped {
			break // cannot happen: the defaults hold every rule
		}
	}
	return v, skipped
}

// Nested groups values for a scope as {group: {key: value}}: "client" gives what the
// game is sent (client and both), "server" what the API uses, "" everything.
func (s *Schema) Nested(v Values, scope string) map[string]map[string]any {
	out := map[string]map[string]any{}
	for _, g := range s.Groups {
		for _, st := range g.Settings {
			if scope != "" && st.Scope != "both" && st.Scope != scope {
				continue
			}
			if out[g.ID] == nil {
				out[g.ID] = map[string]any{}
			}
			out[g.ID][st.Key] = v[g.ID+"."+st.Key]
		}
	}
	return out
}

func (s *Schema) broken(v Values) []rule {
	var out []rule
	for _, r := range s.rules {
		a, b := num(v[r.a]), num(v[r.b])
		if (r.strict && !(a < b)) || (!r.strict && !(a <= b)) {
			out = append(out, r)
		}
	}
	return out
}

func num(x any) float64 {
	switch n := x.(type) {
	case int64:
		return float64(n)
	case float64:
		return n
	}
	return math.NaN()
}

func (st *Setting) check(raw json.RawMessage) (any, error) {
	var x any
	if err := json.Unmarshal(raw, &x); err != nil {
		return nil, fmt.Errorf("not JSON")
	}
	switch st.Type {
	case "bool":
		b, ok := x.(bool)
		if !ok {
			return nil, fmt.Errorf("want true or false")
		}
		return b, nil
	case "enum":
		str, ok := x.(string)
		if !ok {
			return nil, fmt.Errorf("want one of %s", strings.Join(st.Options, ", "))
		}
		for _, o := range st.Options {
			if o == str {
				return str, nil
			}
		}
		return nil, fmt.Errorf("%q is not one of %s", str, strings.Join(st.Options, ", "))
	case "int", "number":
		f, ok := x.(float64)
		if !ok {
			return nil, fmt.Errorf("want a number")
		}
		if st.Type == "int" && f != math.Trunc(f) {
			return nil, fmt.Errorf("want a whole number")
		}
		if st.Min != nil && f < *st.Min {
			return nil, fmt.Errorf("below the minimum %v", *st.Min)
		}
		if st.Max != nil && f > *st.Max {
			return nil, fmt.Errorf("above the maximum %v", *st.Max)
		}
		if st.Type == "int" {
			return int64(f), nil
		}
		return f, nil
	}
	return nil, fmt.Errorf("unknown type %q", st.Type)
}

// Int reads an int setting. It panics on a key the schema lacks: a typo in server code,
// caught by the first test that touches it.
func (v Values) Int(key string) int {
	n, ok := v[key].(int64)
	if !ok {
		panic("gameconfig: no int setting " + key)
	}
	return int(n)
}
