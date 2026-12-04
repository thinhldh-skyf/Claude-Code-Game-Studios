// Pure formatting and date helpers for the admin pages. No DOM here, so the unit tests
// (tests/unit/admin/) can run them under plain Node.

const intFmt = new Intl.NumberFormat("en-US");

/** 12345 → "12,345". Non-finite numbers → "—". */
export function fmtInt(n: number): string {
  return Number.isFinite(n) ? intFmt.format(Math.round(n)) : "—";
}

/** Milliseconds as the two largest units: "1h 05m", "4m 12s", "38s", "0s". */
export function fmtDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const s = Math.round(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p2 = (n: number) => String(n).padStart(2, "0");
  if (d > 0) return `${d}d ${p2(h)}h`;
  if (h > 0) return `${h}h ${p2(m)}m`;
  if (m > 0) return `${m}m ${p2(sec)}s`;
  return `${sec}s`;
}

/** Bytes as B / KB / MB with one decimal above 1 KB. */
export function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** part / whole as a percentage with no decimals ("—" when whole is 0). */
export function fmtPct(part: number, whole: number): string {
  if (!whole) return "—";
  return `${Math.round((part / whole) * 100)}%`;
}

/** An instant as "2026-12-04 14:03" (or with seconds) in a time zone. */
export function fmtWhen(iso: string, tz: string, seconds = false): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const parts = partsIn(d, tz);
  const base = `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
  return seconds ? `${base}:${parts.second}` : base;
}

/** How long ago an instant was, coarsely: "just now", "5 min ago", "3 h ago", "2 d ago". */
export function fmtAgo(iso: string, now: Date): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "—";
  const s = Math.max(0, Math.round((now.getTime() - t) / 1000));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

/** First block of a UUID, for tables; the full id stays in the link and title. */
export function shortId(id: string): string {
  return id.split("-")[0] ?? id;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A series bucket ("2026-12-04T14:00") as an axis label: "Dec 4" or "Dec 4 14:00". */
export function fmtBucket(t: string, bucket: "hour" | "day"): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(t);
  if (!m) return t;
  const day = `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}`;
  return bucket === "day" ? day : `${day} ${m[4]}:00`;
}

/** camelCase setting key → "Camel case". */
export function humanize(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// ---- dates (YYYY-MM-DD strings in a time zone) ----

interface Parts {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
}

function partsIn(d: Date, tz: string): Parts {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const out: Record<string, string> = {};
  for (const p of f.formatToParts(d)) out[p.type] = p.value;
  return out as unknown as Parts;
}

/** Today's date in a time zone, "YYYY-MM-DD". */
export function todayIn(tz: string, now: Date): string {
  const p = partsIn(now, tz);
  return `${p.year}-${p.month}-${p.day}`;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar date written YYYY-MM-DD. */
export function isDate(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** A YYYY-MM-DD date moved by n days (calendar arithmetic, no time zone). */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Days covered by an inclusive date range: 2026-12-01..2026-12-01 → 1. */
export function rangeDays(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86400000) + 1;
}

/** The last `days` days ending today, inclusive. */
export function lastDays(days: number, today: string): { from: string; to: string } {
  return { from: addDays(today, -(days - 1)), to: today };
}

/** Why a picked range can't be asked for, or null when it can. */
export function rangeProblem(from: string, to: string, maxDays: number): string | null {
  if (!isDate(from) || !isDate(to)) return "Pick a start and an end date.";
  const n = rangeDays(from, to);
  if (n < 1) return "The start date is after the end date.";
  if (n > maxDays) return `At most ${maxDays} days (dashboard.maxRangeDays).`;
  return null;
}
