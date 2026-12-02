# Hình Nhân — build & run

A Vietnamese folk-horror point-and-click puzzle adventure. One **Go** binary serves
the bilingual **landing page**, the **game**, the data-driven **content**, and the
**JSON API** on a single port, backed by **Postgres** (saves/progress) and
**Redis** (sessions). The game client is a lean, data-driven **TypeScript** engine
(DOM + CSS for UI, Canvas2D for atmosphere) — no heavy renderer, so it loads
instantly and runs smoothly.

```
/ (one port, default :8080)
  /            landing page (vi/en)
  /play        the game
  /api/*       session, saves, progress, collection, endings, settings
  /content/*   data-driven game content + i18n + art  (served from ./content)
```

Nothing is hardcoded: all story, text, numbers, puzzles and art live in `./content`
(JSON + string tables + assets). New chapters = new data files, no code change.

## Prerequisites
- Go ≥ 1.25, Node ≥ 20
- Postgres running (you have one on :5432) and Redis running (on :6379)

## 1. Configure (env-driven, no secrets in code)
Copy `server/env.example` to `server/.env` and set your real Postgres URL:

```bash
cp server/env.example server/.env
# edit server/.env — set DATABASE_URL to your real credentials, e.g.
# DATABASE_URL=postgres://USER:PASSWORD@localhost:5432/hinhnhan?sslmode=disable
```

Create the database once (any name you set in DATABASE_URL):

```bash
createdb hinhnhan   # or: psql -c 'CREATE DATABASE hinhnhan;'
```

Migrations run automatically on boot (`HN_DB_AUTOMIGRATE=true`).

> The server also runs **without** Postgres: it degrades gracefully and the client
> falls back to `localStorage` saves. Redis is optional too (in-memory fallback).

## 2. Build the web client
```bash
cd web
npm install
npm run build        # outputs web/dist (served by the Go binary)
cd ..
```

## 3. Run the server
```bash
cd server
go run ./cmd/server        # from repo root also works with HN_WEB_DIST/HN_CONTENT_DIR
```
Open **http://localhost:8080** (landing) or **http://localhost:8080/play** (game).

### One-shot from repo root
```bash
( cd web && npm install && npm run build )
( cd server && GOFLAGS=-mod=mod go build -o ../hn-server ./cmd/server )
HN_WEB_DIST=web/dist HN_CONTENT_DIR=content ./hn-server
```

## Dev mode (hot reload)
Run the Go server (API + content) and Vite together; Vite proxies `/api` and
`/content` to :8080 so it stays single-origin:
```bash
cd server && go run ./cmd/server &      # :8080
cd web && npm run dev                    # :5173, proxies to :8080
```

## Content model (data-driven)
- `content/game.json` — chapters, item/collectible/ending catalogs, hint config
- `content/i18n/vi.json`, `content/i18n/en.json` — every player-facing string
- `content/chapters/c1.json` — Chapter 1 "bản 2" (GDD v2): 7 areas, 12 puzzles,
  13 usable items, 8 scare beats, 3 hidden paper figures, keepsake I (fully playable)
- `content/chapters/c2.json … c10.json` — navigable data stubs (scripted in the
  design docs; content to be authored)
- `content/assets/{bg,items,audio}` — art and sound

Puzzle kinds the engine ships: `codelock`, `sequence`, `choose`, `match`,
`tuning`, `reveal` (slider or degree dial), `form`, `assemble`, `incense`,
`counter` (tape counter), `wheels` (petition), `rotate` (shadow frame, torn page)
and `almanac` (Vietnamese lunar-calendar lookup, `web/src/engine/lunar.ts`).
Scenes are scripted with a small action DSL (`goto`, `setFlag`, `give`,
`dialogue`, `puzzle`, `if`, `vision`, `document`, `inspect`, …). Hotspots take
item-use handlers (`use: { lamp: [...] }`): click an inventory item to hold it,
then click where to use it. `hintPlan` picks which hint ladder the HUD incense
answers; `timers` run timed scene events; `{ env: "reduceScare" }` lets content
branch on the fewer-scares setting.

Checks (run from `web/`):
```bash
npm run test:all     # typecheck + content validator + unit tests + Chapter 1 playthrough
npm run test:unit    # node:test — script (conditions/actions), lunar calendar, scene timers
npm run test:e2e     # Playwright — plays Chapter 1 to the ending, opens every scene and close-up
```
`test:e2e` starts its own server on :8099 (`tools/ci/test-server.sh`: builds the web app
and the Go binary, persistence off so each run starts clean). First time on a new
machine, install the browser's system libraries once:
```bash
sudo npx playwright install-deps chromium
```
The playthrough's answers live in `tests/integration/fixtures/c1-walkthrough.ts`;
changing a puzzle answer in content means updating that file too.

## Art pipeline (ComfyUI, optional)
The backgrounds and item icons in `content/assets` are the approved Đông Hồ
artwork from the design canvas (Chapter 1: 10 scene images, 15 item icons). To generate the remaining scene art with
ComfyUI, see `tools/comfyui/README.md` — it batch-generates from
`tools/comfyui/prompts.json` into `content/assets/` when a ComfyUI server is up.

## Verified
Chapter 1 v2 played start to finish in the browser (ferry → banyan → gate →
altar → workshop/room → well → courtyard → end card, 0 JS errors); screens in
`production/qa/evidence/c1v2-*.jpg`. API health, single-port serving,
Redis sessions, and graceful Postgres fallback all confirmed.
