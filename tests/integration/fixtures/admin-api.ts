// A fake admin API for the /admin Playwright tests. The test server runs without a
// database (so the real /api/admin answers 503); this answers in the browser instead,
// with the same JSON shapes as server/internal/httpserver/admin*.go, and records every
// call so a test can check what the page sent. Numbers are hand-picked so a test can
// look for them on the page.
import type { Page, Route } from "@playwright/test";

export const P1 = "a1b2c3d4-0000-4000-8000-000000000001";
export const P2 = "b2c3d4e5-0000-4000-8000-000000000002";
export const S1 = "c3d4e5f6-0000-4000-8000-000000000003";
/** An error message a player's browser could send; must show as text, never run. */
export const XSS = `<img src=x onerror="window.__pwned=1">boom`;

export interface Call {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
  adminHeader: string | null;
}

const day = (d: number) => `2026-12-0${d}T00:00`;

function settingsFixture() {
  return {
    groups: [
      {
        id: "hints", label: "Hints and incense", settings: [
          { key: "incenseStart", full: "hints.incenseStart", type: "int", default: 4, min: 0, max: 20, unit: "sticks", scope: "client", description: "Incense sticks a new chapter starts with.", value: 4 },
          { key: "cap", full: "hints.cap", type: "int", default: 6, min: 1, max: 20, unit: "sticks", scope: "client", description: "Most sticks a player can hold.", value: 8, override: { key: "hints.cap", value: 8, updatedBy: "thinh", updatedAt: "2026-12-03T09:00:00Z" } },
        ],
      },
      {
        id: "ui", label: "Interface", settings: [
          { key: "showHotspots", full: "ui.showHotspots", type: "bool", default: false, scope: "client", description: "Outline every hotspot.", value: false },
          { key: "textSpeed", full: "ui.textSpeed", type: "enum", default: "normal", options: ["slow", "normal", "fast"], scope: "client", description: "How fast dialogue appears.", value: "normal" },
          { key: "fadeSec", full: "ui.fadeSec", type: "number", default: 0.4, min: 0, max: 2, step: 0.1, unit: "s", scope: "client", description: "Scene fade length.", value: 0.4 },
        ],
      },
      {
        id: "dashboard", label: "Admin dashboard", settings: [
          { key: "defaultRangeDays", full: "dashboard.defaultRangeDays", type: "int", default: 7, min: 1, max: 366, unit: "days", scope: "server", description: "Default range.", value: 7 },
          { key: "maxRangeDays", full: "dashboard.maxRangeDays", type: "int", default: 366, min: 1, max: 3660, unit: "days", scope: "server", description: "Longest range.", value: 366 },
          { key: "pageSize", full: "dashboard.pageSize", type: "int", default: 50, min: 5, max: 1000, unit: "rows", scope: "server", description: "Rows per page.", value: 2 },
          { key: "liveTickMs", full: "dashboard.liveTickMs", type: "int", default: 5000, min: 1000, max: 60000, unit: "ms", scope: "server", description: "Tick.", value: 5000 },
          { key: "liveChartMinutes", full: "dashboard.liveChartMinutes", type: "int", default: 10, min: 1, max: 120, unit: "minutes", scope: "server", description: "Chart span.", value: 10 },
          { key: "liveFeedRows", full: "dashboard.liveFeedRows", type: "int", default: 200, min: 20, max: 2000, unit: "rows", scope: "server", description: "Feed rows.", value: 200 },
          { key: "sessionEventsMax", full: "dashboard.sessionEventsMax", type: "int", default: 2000, min: 100, max: 20000, unit: "events", scope: "server", description: "Events per session.", value: 2000 },
        ],
      },
    ],
    rules: ["hints.incenseStart <= hints.cap", "dashboard.pageSize <= dashboard.maxPageSize"],
    ignored: [] as string[],
  };
}

export class FakeAdmin {
  calls: Call[] = [];
  role: "admin" | "viewer" = "admin";
  signedIn = false;
  password = "test-only-password";
  config = settingsFixture();
  saves = [
    { player: P1, slot: 0, label: "Autosave", chapter: "c1", updatedAt: "2026-12-03T10:00:00Z", bytes: 2048 },
    { player: P1, slot: 1, label: "Before the well", chapter: "c2", updatedAt: "2026-12-03T11:00:00Z", bytes: 3100 },
  ];
  unlocked = ["c1"];
  /** The realtime stream's body; a test can replace it. */
  liveBody = "";

  constructor() {
    this.liveBody = FakeAdmin.tick({ sessions: 3, players: 2, eventsPerMinute: 41, errorsPerMinute: 0 }, [
      { id: 10, session: S1, player: P1, at: "2026-12-04T08:00:01Z", type: "scene_enter", chapter: "c1", scene: "altar" },
      { id: 11, session: S1, player: P1, at: "2026-12-04T08:00:03Z", type: "puzzle_solve", chapter: "c1", puzzle: "tablets", data: { ms: 4100 } },
    ]);
  }

  static tick(now: object, events: object[], extra = ""): string {
    const t = { at: "2026-12-04T08:00:05Z", now, events, logs: [{ seq: 1, at: "2026-12-04T08:00:04Z", level: "WARN", msg: "slow query", attrs: { ms: "812" } }], liveWindowSec: 90 };
    return `retry: 600000\nevent: tick\ndata: ${JSON.stringify(t)}\n\n${extra}`;
  }

  async install(page: Page): Promise<void> {
    await page.route("**/api/admin/**", (route) => this.handle(route));
  }

  private json(route: Route, status: number, body: unknown) {
    return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  }

  private async handle(route: Route) {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/admin/, "");
    const method = req.method();
    let body: unknown = null;
    try {
      body = req.postDataJSON();
    } catch {
      body = req.postData();
    }
    this.calls.push({ method, path, query: Object.fromEntries(url.searchParams), body, adminHeader: await req.headerValue("x-hn-admin") });
    const q = url.searchParams;

    if (method !== "GET" && (await req.headerValue("x-hn-admin")) !== "1") return this.json(route, 403, { error: "missing_header", message: "needs X-HN-Admin" });
    if (path === "/login" && method === "POST") {
      const b = body as { username: string; password: string };
      if (b.username !== "thinh" || b.password !== this.password) return this.json(route, 401, { error: "bad_credentials", message: "wrong username or password" });
      this.signedIn = true;
      return this.json(route, 200, { username: "thinh", role: this.role });
    }
    if (!this.signedIn) return this.json(route, 401, { error: "not_signed_in", message: "sign in at /admin" });
    const adminOnly = method !== "GET" || path.startsWith("/audit") || path.startsWith("/admins");
    if (adminOnly && this.role !== "admin" && !["/logout", "/password"].includes(path)) return this.json(route, 403, { error: "role", message: "your role (viewer) can't do this" });

    switch (true) {
      case path === "/me":
        return this.json(route, 200, { username: "thinh", role: this.role });
      case path === "/logout":
        this.signedIn = false;
        return route.fulfill({ status: 204 });
      case path === "/overview":
        return this.json(route, 200, {
          playersTotal: 1234, playersNew: 56, playersActive: 789, sessions: 2345, sessionsEndedOk: 2000, playMsTotal: 7_200_000 * 10, playMsMedian: 754_000,
          liveSessions: 3, liveWindowSecs: 90, savesTotal: 321, chaptersEnded: 98, puzzlesSolved: 4321, hints: 210, errors: 7,
          devices: { desktop: 1500, phone: 700, tablet: 145 }, locales: { vi: 2000, en: 345 },
          from: `${q.get("from") ?? "2026-11-28"}T00:00:00Z`, to: `${q.get("to") ?? "2026-12-04"}T23:59:59Z`,
        });
      case path === "/series":
        return this.json(route, 200, {
          bucket: "day", tz: q.get("tz") ?? "UTC",
          points: [1, 2, 3, 4].map((d) => ({ t: day(d), sessions: 300 + d * 20, players: 200 + d * 10, newPlayers: 10 + d, playMs: 3_600_000 * d, chaptersEnded: d * 3, puzzlesSolved: 500 + d * 40, hints: 30 + d, errors: d === 3 ? 7 : 0 })),
        });
      case path === "/funnel":
        return this.json(route, 200, [
          { id: "c1", order: 1, titleKey: "ch.c1.title", playable: true, started: 800, finished: 400 },
          { id: "c2", order: 2, titleKey: "ch.c2.title", playable: true, started: 300, finished: 90 },
          { id: "c3", order: 3, titleKey: "ch.c3.title", playable: false, started: 0, finished: 0 },
        ]);
      case path.startsWith("/funnel/"):
        return this.json(route, 200, [{ scene: "altar", players: 700, visits: 1500 }, { scene: "well", players: 420, visits: 600 }]);
      case path === "/puzzles":
        return this.json(route, 200, [
          { chapter: "c1", puzzle: "tablets", opened: 700, solved: 650, wrong: 120, hints: 40, freeHints: 12, medianSolveSec: 95 },
          { chapter: "c1", puzzle: "cabinet", opened: 600, solved: 380, wrong: 900, hints: 160, freeHints: 30, medianSolveSec: 410 },
          { chapter: "c2", puzzle: "gio_ty", opened: 250, solved: 0, wrong: 75, hints: 10, freeHints: 0, medianSolveSec: null },
        ]);
      case path === "/errors":
        return this.json(route, 200, [{ message: XSS, where: "puzzles.ts:812", count: 7, sessions: 3, first: "2026-12-03T01:00:00Z", last: "2026-12-04T07:59:00Z", chapter: "c1", scene: "altar", version: "0.1.0" }]);
      case path === "/players":
        return this.json(route, 200, {
          total: 3,
          rows: [
            { id: P1, createdAt: "2026-11-20T10:00:00Z", lastSeen: "2026-12-04T07:00:00Z", locale: "vi", sessions: 12, playMs: 9_000_000, saves: 2, chapters: 1 },
            { id: P2, createdAt: "2026-11-25T10:00:00Z", lastSeen: "2026-12-02T07:00:00Z", locale: "en", sessions: 2, playMs: 600_000, saves: 0, chapters: 1 },
          ].slice(Number(q.get("offset") ?? 0), Number(q.get("offset") ?? 0) + Number(q.get("limit") ?? 50)),
        });
      case path === `/players/${P1}`:
        return this.json(route, 200, {
          id: P1, createdAt: "2026-11-20T10:00:00Z", lastSeen: "2026-12-04T07:00:00Z", locale: "vi", sessions: 12, playMs: 9_000_000, saves: this.saves.length, chapters: this.unlocked.length,
          progress: { chapters: this.unlocked }, settings: { textScale: 1.2 }, saveSlots: this.saves, endings: ["e_quiet"], collection: ["comb"],
          recentSessions: [{ id: S1, player: P1, started: "2026-12-04T07:00:00Z", lastSeen: "2026-12-04T07:40:00Z", activeMs: 2_400_000, locale: "vi", device: "desktop", viewport: "1280x720", version: "0.1.0", events: 2 }],
        });
      case /^\/players\/[^/]+$/.test(path):
        return this.json(route, 404, { error: "not_found", message: "no such player" });
      case /^\/players\/[^/]+\/saves\/\d+$/.test(path) && method === "GET":
        return this.json(route, 200, { scene: "altar", inventory: ["comb"] });
      case /^\/players\/[^/]+\/saves\/\d+$/.test(path) && method === "DELETE": {
        const slot = Number(path.split("/").pop());
        this.saves = this.saves.filter((s) => s.slot !== slot);
        return route.fulfill({ status: 204 });
      }
      case /^\/players\/[^/]+\/chapters\/\w+$/.test(path): {
        const ch = path.split("/").pop()!;
        if (!this.unlocked.includes(ch)) this.unlocked.push(ch);
        return this.json(route, 200, { chapters: this.unlocked });
      }
      case /^\/players\/[^/]+\/reset$/.test(path):
        this.unlocked = [];
        return route.fulfill({ status: 204 });
      case path === "/sessions":
        return this.json(route, 200, { total: 1, rows: [{ id: S1, player: P1, started: "2026-12-04T07:00:00Z", lastSeen: "2026-12-04T07:40:00Z", ended: "2026-12-04T07:40:00Z", activeMs: 2_400_000, locale: "vi", device: "desktop", viewport: "1280x720", version: "0.1.0", events: 2 }] });
      case path === `/sessions/${S1}/events`:
        return this.json(route, 200, [
          { id: 10, session: S1, player: P1, at: "2026-12-04T07:00:00Z", type: "session_start", data: { device: "desktop" } },
          { id: 11, session: S1, player: P1, at: "2026-12-04T07:02:05Z", type: "puzzle_solve", chapter: "c1", puzzle: "tablets", data: { ms: 4100 } },
          { id: 12, session: S1, player: P1, at: "2026-12-04T07:03:00Z", type: "error", chapter: "c1", scene: "altar", data: { message: XSS } },
        ]);
      case path === "/saves":
        return this.json(route, 200, { total: this.saves.length, rows: this.saves.filter((s) => !q.get("chapter") || s.chapter === q.get("chapter")) });
      case path === "/config":
        return this.json(route, 200, this.config);
      case path.startsWith("/config/"): {
        const key = decodeURIComponent(path.slice("/config/".length));
        const s = this.config.groups.flatMap((g) => g.settings).find((x) => x.full === key) as Record<string, unknown> | undefined;
        if (!s) return this.json(route, 404, { error: "no_setting", message: "not a setting" });
        if (method === "PUT") {
          const v = (body as { value: unknown }).value;
          if (key === "hints.incenseStart" && typeof v === "number" && v > 8) return this.json(route, 400, { error: "bad_value", message: "hints.incenseStart <= hints.cap: 9 > 8" });
          s.value = v;
          s.override = { key, value: v, updatedBy: "thinh", updatedAt: "2026-12-04T08:00:00Z" };
          return this.json(route, 200, { key, value: v });
        }
        s.value = s.default;
        delete s.override;
        return this.json(route, 200, { key, value: s.default });
      }
      case path === "/logs":
        return this.json(route, 200, {
          kept: 2000,
          lines: [
            { seq: 3, at: "2026-12-04T08:00:03Z", level: "ERROR", msg: "admin realtime query failed", attrs: { err: "timeout" } },
            { seq: 2, at: "2026-12-04T08:00:02Z", level: "INFO", msg: "request", attrs: { path: "/api/saves", status: "200" } },
          ],
        });
      case path.startsWith("/live"):
        // a stream that ends with "signedout" means the session is gone from then on
        if (this.liveBody.includes("event: signedout")) this.signedIn = false;
        return route.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" }, body: this.liveBody });
      case path === "/audit":
        return this.json(route, 200, [
          { id: 3, at: "2026-12-04T08:00:00Z", adminId: 1, adminName: "thinh", action: "config_set", target: "hints.cap", before: { value: 6 }, after: { value: 8 }, ip: "127.0.0.1" },
          { id: 2, at: "2026-12-04T07:59:00Z", adminName: "mallory", action: "login_failed", target: "mallory", ip: "203.0.113.9" },
          { id: 1, at: "2026-12-04T07:00:00Z", adminId: 1, adminName: "thinh", action: "login", target: "", ip: "127.0.0.1" },
        ]);
      case path === "/admins" && method === "GET":
        return this.json(route, 200, [
          { id: 1, username: "thinh", role: "admin", disabled: false, createdAt: "2026-12-01T00:00:00Z", lastLoginAt: "2026-12-04T07:00:00Z" },
          { id: 2, username: "watcher", role: "viewer", disabled: false, createdAt: "2026-12-02T00:00:00Z" },
        ]);
      case path === "/admins" && method === "POST":
        return this.json(route, 201, { id: 3, username: (body as { username: string }).username, role: (body as { role: string }).role, disabled: false, createdAt: "2026-12-04T08:00:00Z" });
      case /^\/admins\/\d+$/.test(path):
        return this.json(route, 200, { id: 2, username: "watcher", role: "viewer", disabled: true, createdAt: "2026-12-02T00:00:00Z" });
      default:
        return this.json(route, 404, { error: "not_found", message: `fake admin has no ${method} ${path}` });
    }
  }
}
