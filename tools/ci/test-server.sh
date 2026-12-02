#!/usr/bin/env sh
# Starts a throw-away game server for the Playwright tests: builds the web app and the
# Go binary, then serves on :8099 with persistence off, so saves fall back to the
# browser's localStorage and every test starts clean. The DSN "none" fails to parse at
# once (a real but closed address can hang for minutes on WSL) and Redis on port 0
# fails its 2 s ping, so the server is up in ~3 s.
# Run from anywhere; Playwright's webServer calls it.
set -e
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT/web" && npm run build >/dev/null
BIN="$(mktemp -d)/hn-test-server"
cd "$ROOT/server" && GOPROXY=off GOSUMDB=off GOFLAGS=-mod=mod go build -o "$BIN" ./cmd/server
cd "$ROOT"
HN_ADDR=":${HN_TEST_PORT:-8099}" HN_ENV=test HN_WEB_DIST=web/dist HN_CONTENT_DIR=content \
DATABASE_URL="none" REDIS_ADDR="127.0.0.1:0" \
exec "$BIN"
