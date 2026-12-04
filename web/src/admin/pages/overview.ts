// Overview: the headline numbers for the range, activity over time, play time,
// progress, errors, and which devices and languages players use.
import { api } from "../api";
import { chartCard, shareBars, type ChartCard } from "../charts";
import type { Ctx } from "../ctx";
import { h, icon } from "../dom";
import { fmtBucket, fmtDuration, fmtInt, fmtPct } from "../format";

function tile(label: string, value: string, sub?: string, kind?: "live" | "critical", href?: string): HTMLElement {
  const inner = [
    h("span", { class: "tile-label" }, kind === "live" ? h("span", { class: "pulse", "aria-hidden": "true" }) : null, kind === "critical" ? icon("alert") : null, label),
    h("span", { class: "tile-value" }, value),
    sub ? h("span", { class: "tile-sub" }, sub) : null,
  ];
  return href ? h("a", { class: `tile ${kind ?? ""}`, href }, ...inner) : h("div", { class: `tile ${kind ?? ""}` }, ...inner);
}

const LOCALES: Record<string, string> = { vi: "Vietnamese", en: "English" };

export async function overview(ctx: Ctx): Promise<void> {
  const [o, s] = await Promise.all([api.overview(ctx.range), api.series(ctx.range)]);
  const q = new URLSearchParams({ from: ctx.range.from, to: ctx.range.to, tz: ctx.range.tz }).toString();

  const tiles = h("div", { class: "tiles" },
    tile("Playing now", fmtInt(o.liveSessions), `heard from in the last ${o.liveWindowSecs}s`, "live", "#/realtime"),
    tile("Active players", fmtInt(o.playersActive), `${fmtInt(o.playersNew)} new · ${fmtInt(o.playersTotal)} all time`, undefined, `#/players`),
    tile("Sessions", fmtInt(o.sessions), `${fmtPct(o.sessionsEndedOk, o.sessions)} closed cleanly`, undefined, `#/sessions?${q}`),
    tile("Median session", fmtDuration(o.playMsMedian), `${fmtDuration(o.playMsTotal)} played in all`),
    tile("Chapters finished", fmtInt(o.chaptersEnded), undefined, undefined, `#/funnel?${q}`),
    tile("Puzzles solved", fmtInt(o.puzzlesSolved), `${fmtInt(o.hints)} hints used`, undefined, `#/puzzles?${q}`),
    tile("Save slots", fmtInt(o.savesTotal), "all time", undefined, "#/saves"),
    tile("Errors", fmtInt(o.errors), o.errors ? "from players' browsers" : "none in this range", o.errors ? "critical" : undefined, `#/errors?${q}`),
  );

  const labels = s.points.map((p) => fmtBucket(p.t, s.bucket));
  const per = s.bucket === "hour" ? "per hour" : "per day";
  const playUnit = Math.max(0, ...s.points.map((p) => p.playMs)) >= 2 * 3_600_000 ? 3_600_000 : 60_000;
  const charts: ChartCard[] = [
    chartCard({
      title: "Players and sessions", sub: `${per}, ${s.tz}`, kind: "line", labels, labelHead: s.bucket === "hour" ? "Hour" : "Day",
      series: [
        { label: "Sessions", data: s.points.map((p) => p.sessions), color: 1 },
        { label: "Players", data: s.points.map((p) => p.players), color: 2 },
        { label: "New players", data: s.points.map((p) => p.newPlayers), color: 3 },
      ],
    }),
    chartCard({
      title: "Play time", sub: `active time ${per}`, kind: "bar", labels, labelHead: s.bucket === "hour" ? "Hour" : "Day",
      // in whole hours or minutes, so the axis steps are round rather than odd ms counts
      series: [{ label: "Play time", data: s.points.map((p) => p.playMs / playUnit), color: 1 }],
      fmt: (n) => fmtDuration(n * playUnit),
    }),
    chartCard({
      title: "Progress", sub: per, kind: "line", labels, labelHead: s.bucket === "hour" ? "Hour" : "Day",
      series: [
        { label: "Puzzles solved", data: s.points.map((p) => p.puzzlesSolved), color: 1 },
        { label: "Hints", data: s.points.map((p) => p.hints), color: 2 },
        { label: "Chapters finished", data: s.points.map((p) => p.chaptersEnded), color: 3 },
      ],
    }),
    chartCard({
      title: "Errors", sub: per, kind: "bar", labels, labelHead: s.bucket === "hour" ? "Hour" : "Day",
      series: [{ label: "Errors", data: s.points.map((p) => p.errors), color: "critical" }],
    }),
  ];
  ctx.onCleanup(() => charts.forEach((c) => c.destroy()));

  ctx.root.replaceChildren(
    h("p", { class: "muted small range-note" }, `${ctx.range.from} to ${ctx.range.to}, both days included (${ctx.tz})`),
    tiles,
    h("div", { class: "grid-2" }, ...charts.map((c) => c.el)),
    h("div", { class: "grid-2" }, shareBars("Devices", o.devices), shareBars("Languages", o.locales, LOCALES)),
  );
}
