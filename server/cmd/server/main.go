// Command server is the single Hình Nhân binary: it serves the bilingual landing
// page, the game SPA, and the JSON API on one port, backed by Postgres + Redis.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
	_ "time/tzdata" // the admin's charts take any IANA time zone, even on a bare image

	"github.com/hinhnhan/server/internal/cache"
	"github.com/hinhnhan/server/internal/config"
	"github.com/hinhnhan/server/internal/gameconfig"
	"github.com/hinhnhan/server/internal/httpserver"
	"github.com/hinhnhan/server/internal/logring"
	"github.com/hinhnhan/server/internal/store"
)

func main() {
	// Every log line also goes to an in-memory ring the admin's Logs page reads. Its
	// size is dashboard.logBufferLines, set once the overrides are read below.
	ring := logring.New(1000)
	slog.SetDefault(slog.New(ring.Handler(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))))

	cfg := config.Load()
	ctx, cancelRun := context.WithCancel(context.Background())
	defer cancelRun()

	// A config file that breaks its own rules stops the server: better than serving a
	// game tuned by a typo.
	schema, err := gameconfig.Load(cfg.GameConfig)
	if err != nil {
		slog.Error("cannot start", "err", err)
		os.Exit(1)
	}

	st := store.Open(ctx, cfg.DatabaseURL, cfg.AutoMigrate)
	defer st.Close()
	live := gameconfig.NewLive(schema, st.ConfigOverrides)
	live.Refresh(ctx)
	go live.Run(ctx, cfg.ConfigRefresh)
	v := live.Current()
	ring.Resize(v.Int("dashboard.logBufferLines"))
	if err := httpserver.BootstrapAdmin(ctx, st, cfg.AdminUser, cfg.AdminPassword, v.Int("admin.passwordMinLength"), v.Int("admin.bcryptCost")); err != nil {
		slog.Error("cannot create the first admin", "err", err)
		os.Exit(1)
	}
	ca := cache.New(ctx, cfg.RedisAddr, cfg.RedisPass, cfg.RedisDB)
	defer ca.Close()

	// Play data older than telemetry.retentionDays is deleted every purgeEveryHours.
	go func() {
		for {
			v := live.Current()
			days := v.Int("telemetry.retentionDays")
			if ev, ss, err := st.PurgeTelemetry(ctx, time.Now().AddDate(0, 0, -days)); err == nil && ev+ss > 0 {
				slog.Info("telemetry purged", "events", ev, "sessions", ss, "olderThanDays", days)
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(time.Duration(v.Int("telemetry.purgeEveryHours")) * time.Hour):
			}
		}
	}()

	srv := &http.Server{
		Addr:              cfg.Addr,
		Handler:           httpserver.New(cfg, st, ca, live).WithLogs(ring).Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		slog.Info("hình nhân server listening",
			"addr", cfg.Addr, "env", cfg.Env,
			"postgres", st.Healthy(), "redis", ca.Healthy(),
			"web", cfg.WebDist, "content", cfg.ContentDir, "gameConfig", cfg.GameConfig)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("listen failed", "err", err)
			os.Exit(1)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop
	slog.Info("shutting down")
	shctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(shctx)
}
