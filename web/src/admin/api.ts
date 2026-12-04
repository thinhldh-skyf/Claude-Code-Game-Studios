// The admin API client. Every call sends the session cookie; every call that changes
// something also sends X-HN-Admin: 1, which the server demands (a page on another site
// cannot add it). A 401 anywhere hands control back to the sign-in screen.
import type {
  AdminAccount, AuditEntry, ConfigView, ErrorGroup, FunnelRow, LogLine, Me, Overview, Page,
  PlayEvent, PlayerDetail, PlayerRow, PlaySession, PuzzleStat, SaveRow, SceneReach, Series, SettingValue,
} from "./types";

/** An error the server answered with ({error, message}) or a network failure (status 0). */
export class ApiError extends Error {
  constructor(public status: number, public slug: string, message: string, public retryAfter?: number) {
    super(message);
  }
}

let onSignedOut: () => void = () => {};

/** Sets what happens when the server says the session is gone. */
export function setSignedOutHandler(fn: () => void): void {
  onSignedOut = fn;
}

type Query = Record<string, string | number | undefined | null>;

function withQuery(path: string, q?: Query): string {
  if (!q) return path;
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

async function call<T>(method: string, path: string, body?: unknown, quiet401 = false): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (method !== "GET") headers["X-HN-Admin"] = "1";
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(`/api/admin${path}`, {
      method,
      headers,
      credentials: "same-origin",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "network", "Can't reach the server. Check that it is running.");
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // Not JSON: a proxy error page, or a raw save body that isn't JSON.
  }
  if (!res.ok) {
    const e = (json ?? {}) as { error?: string; message?: string };
    const retry = Number(res.headers.get("Retry-After")) || undefined;
    const err = new ApiError(res.status, e.error ?? "http_" + res.status, e.message ?? `The server answered ${res.status}.`, retry);
    if (res.status === 401 && !quiet401) onSignedOut();
    throw err;
  }
  return (json ?? text) as T;
}

export interface RangeQuery {
  from?: string;
  to?: string;
  tz?: string;
}

export const api = {
  // sign-in
  me: () => call<Me>("GET", "/me", undefined, true),
  login: (username: string, password: string) => call<Me>("POST", "/login", { username, password }, true),
  logout: () => call<void>("POST", "/logout"),
  changePassword: (current: string, next: string) => call<void>("POST", "/password", { current, new: next }),

  // reports
  overview: (r: RangeQuery) => call<Overview>("GET", withQuery("/overview", { ...r })),
  series: (r: RangeQuery) => call<Series>("GET", withQuery("/series", { ...r })),
  funnel: (r: RangeQuery) => call<FunnelRow[]>("GET", withQuery("/funnel", { ...r })),
  scenes: (chapter: string, r: RangeQuery) => call<SceneReach[]>("GET", withQuery(`/funnel/${encodeURIComponent(chapter)}`, { ...r })),
  puzzles: (r: RangeQuery, chapter?: string) => call<PuzzleStat[]>("GET", withQuery("/puzzles", { ...r, chapter })),
  errors: (r: RangeQuery) => call<ErrorGroup[]>("GET", withQuery("/errors", { ...r })),

  // players, sessions, saves
  players: (q: { id?: string; limit?: number; offset?: number }) => call<Page<PlayerRow>>("GET", withQuery("/players", q)),
  player: (id: string) => call<PlayerDetail>("GET", `/players/${encodeURIComponent(id)}`),
  save: (id: string, slot: number) => call<unknown>("GET", `/players/${encodeURIComponent(id)}/saves/${slot}`),
  deleteSave: (id: string, slot: number) => call<void>("DELETE", `/players/${encodeURIComponent(id)}/saves/${slot}`),
  unlockChapter: (id: string, chapter: string) =>
    call<unknown>("POST", `/players/${encodeURIComponent(id)}/chapters/${encodeURIComponent(chapter)}`),
  resetProgress: (id: string) => call<unknown>("POST", `/players/${encodeURIComponent(id)}/reset`),
  sessions: (q: RangeQuery & { player?: string; limit?: number; offset?: number }) =>
    call<Page<PlaySession>>("GET", withQuery("/sessions", { ...q })),
  sessionEvents: (id: string) => call<PlayEvent[]>("GET", `/sessions/${encodeURIComponent(id)}/events`),
  saves: (q: { player?: string; chapter?: string; limit?: number; offset?: number }) => call<Page<SaveRow>>("GET", withQuery("/saves", q)),

  // settings
  config: () => call<ConfigView>("GET", "/config"),
  setConfig: (key: string, value: SettingValue) => call<{ key: string; value: SettingValue }>("PUT", `/config/${encodeURIComponent(key)}`, { value }),
  resetConfig: (key: string) => call<{ key: string; value: SettingValue }>("DELETE", `/config/${encodeURIComponent(key)}`),

  // logs, audit, accounts
  logs: (q: { level?: string; q?: string; limit?: number; before?: number }) =>
    call<{ lines: LogLine[]; kept: number }>("GET", withQuery("/logs", q)),
  audit: (q: { limit?: number; before?: number }) => call<AuditEntry[]>("GET", withQuery("/audit", q)),
  admins: () => call<AdminAccount[]>("GET", "/admins"),
  createAdmin: (username: string, role: string, password: string) => call<AdminAccount>("POST", "/admins", { username, role, password }),
  updateAdmin: (id: number, patch: { role?: string; disabled?: boolean; password?: string }) =>
    call<AdminAccount>("PATCH", `/admins/${id}`, patch),
};

/** The realtime stream's URL with its log filter. */
export function liveUrl(level: string, q: string): string {
  return withQuery("/api/admin/live", { level, q });
}
