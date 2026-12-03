// Package config loads all runtime configuration from the environment.
// There are no hardcoded secrets or endpoints anywhere else in the server —
// every tunable lives here with a documented default.
package config

import (
	"os"
	"strconv"
	"time"

	"github.com/joho/godotenv"
)

type Config struct {
	Addr        string        // HTTP listen address, e.g. ":8080"
	Env         string        // "dev" | "prod"
	CORSOrigins string        // comma-separated allowlist; empty = same-origin only
	DatabaseURL string        // postgres connection string
	AutoMigrate bool          // run SQL migrations on boot
	RedisAddr   string        // host:port
	RedisPass   string        // password ("" if none)
	RedisDB     int           // db index
	WebDist     string        // directory of the built web app (landing + game)
	ContentDir  string        // directory of data-driven game content (json)
	SessionTTL  time.Duration // how long a guest session lives
	// GameConfig is the YAML of tunable game settings (defaults and rules); admin
	// overrides live in Postgres. ConfigRefresh is how often overrides are re-read.
	GameConfig    string
	ConfigRefresh time.Duration
}

// Load reads the environment (optionally seeded from a .env file) and returns a
// fully-populated Config. Missing values fall back to localhost-friendly defaults
// so the server boots out of the box for local development.
func Load() Config {
	// Best-effort .env load; ignore if absent.
	_ = godotenv.Load()
	_ = godotenv.Load("server/.env")

	return Config{
		Addr:        getenv("HN_ADDR", ":8080"),
		Env:         getenv("HN_ENV", "dev"),
		CORSOrigins: getenv("HN_CORS_ORIGINS", ""),
		DatabaseURL: getenv("DATABASE_URL", "postgres://postgres:postgres@localhost:5432/hinhnhan?sslmode=disable"),
		AutoMigrate: getbool("HN_DB_AUTOMIGRATE", true),
		RedisAddr:   getenv("REDIS_ADDR", "localhost:6379"),
		RedisPass:   getenv("REDIS_PASSWORD", ""),
		RedisDB:     getint("REDIS_DB", 0),
		WebDist:     getenv("HN_WEB_DIST", "web/dist"),
		ContentDir:  getenv("HN_CONTENT_DIR", "content"),
		SessionTTL:  getdur("HN_SESSION_TTL", 720*time.Hour),

		GameConfig:    getenv("HN_GAME_CONFIG", "config/game.yaml"),
		ConfigRefresh: getdur("HN_CONFIG_REFRESH", 30*time.Second),
	}
}

func (c Config) IsProd() bool { return c.Env == "prod" }

func getenv(k, def string) string {
	if v, ok := os.LookupEnv(k); ok && v != "" {
		return v
	}
	return def
}

func getbool(k string, def bool) bool {
	if v, ok := os.LookupEnv(k); ok && v != "" {
		if b, err := strconv.ParseBool(v); err == nil {
			return b
		}
	}
	return def
}

func getint(k string, def int) int {
	if v, ok := os.LookupEnv(k); ok && v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			return n
		}
	}
	return def
}

func getdur(k string, def time.Duration) time.Duration {
	if v, ok := os.LookupEnv(k); ok && v != "" {
		if d, err := time.ParseDuration(v); err == nil {
			return d
		}
	}
	return def
}
