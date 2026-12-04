// Report pages: the chapter funnel (and how far into a chapter players get), puzzles
// and hints, and errors from players' browsers.
import { api } from "../api";
import { chartCard } from "../charts";
import type { Ctx } from "../ctx";
import { h, icon, notice, table, type Col } from "../dom";
import { fmtAgo, fmtBucket, fmtDuration, fmtInt, fmtPct, fmtWhen } from "../format";
import type { ErrorGroup, FunnelRow, PuzzleStat, SceneReach } from "../types";

function rangeQs(ctx: Ctx): Record<string, string> {
  return { from: ctx.range.from, to: ctx.range.to, tz: ctx.range.tz };
}

// ---- funnel ----

export async function funnel(ctx: Ctx): Promise<void> {
  const chapter = ctx.sub[0];
  const rows = await api.funnel(ctx.range);
  const title = (r: FunnelRow) => (r.titleKey ? `${r.id.toUpperCase()} · ${ctx.chapterTitle(r.id)}` : r.id);
  const chart = chartCard({
    title: "Chapter funnel", sub: "players who started and finished each chapter in this range", kind: "bar", horizontal: true,
    labels: rows.map(title), labelHead: "Chapter",
    series: [
      { label: "Started", data: rows.map((r) => r.started), color: 1 },
      { label: "Finished", data: rows.map((r) => r.finished), color: 2 },
    ],
    height: Math.max(180, rows.length * 44 + 60),
  });
  ctx.onCleanup(() => chart.destroy());

  const cols: Col<FunnelRow>[] = [
    { key: "ch", label: "Chapter", cell: (r) => title(r), sort: (r) => r.order || 999 },
    { key: "state", label: "State", cell: (r) => (r.playable ? "Playable" : r.titleKey ? "Preview" : "Not in game.json") },
    { key: "started", label: "Started", num: true, cell: (r) => fmtInt(r.started), sort: (r) => r.started },
    { key: "finished", label: "Finished", num: true, cell: (r) => fmtInt(r.finished), sort: (r) => r.finished },
    { key: "rate", label: "Finish rate", num: true, cell: (r) => fmtPct(r.finished, r.started), sort: (r) => (r.started ? r.finished / r.started : -1) },
  ];
  const parts: (HTMLElement | null)[] = [
    chart.el,
    h("section", { class: "card" },
      h("header", { class: "card-head" }, h("h3", null, "Chapters"), h("p", { class: "muted small" }, "Open a chapter to see how far into it players get.")),
      table(cols, rows, {
        sortBy: { key: "ch", dir: "asc" },
        onRow: (r) => ctx.go(`funnel/${encodeURIComponent(r.id)}`, rangeQs(ctx)),
        rowLabel: (r) => `Scenes of ${title(r)}`,
        rowClass: (r) => (r.id === chapter ? "selected" : undefined),
      }),
    ),
  ];
  if (chapter) {
    const scenes = await api.scenes(chapter, ctx.range);
    const sc = chartCard({
      title: `Scenes reached · ${ctx.chapterTitle(chapter)}`, sub: "players who opened each scene at least once", kind: "bar", horizontal: true,
      labels: scenes.map((s) => s.scene), labelHead: "Scene",
      series: [{ label: "Players", data: scenes.map((s) => s.players), color: 1 }],
      height: Math.max(160, scenes.length * 30 + 50),
    });
    ctx.onCleanup(() => sc.destroy());
    const scols: Col<SceneReach>[] = [
      { key: "scene", label: "Scene", cell: (r) => h("span", { class: "mono" }, r.scene), sort: (r) => r.scene },
      { key: "players", label: "Players", num: true, cell: (r) => fmtInt(r.players), sort: (r) => r.players },
      { key: "visits", label: "Visits", num: true, cell: (r) => fmtInt(r.visits), sort: (r) => r.visits },
    ];
    parts.push(h("div", { class: "grid-2" }, sc.el, h("section", { class: "card" }, h("header", { class: "card-head" }, h("h3", null, "Scene table")), table(scols, scenes, { sortBy: { key: "players", dir: "desc" }, empty: "No player opened a scene of this chapter in this range." }))));
  }
  ctx.root.replaceChildren(...parts.filter((p): p is HTMLElement => !!p));
  if (chapter) ctx.root.lastElementChild?.scrollIntoView({ block: "nearest" });
}

// ---- puzzles and hints ----

export async function puzzles(ctx: Ctx): Promise<void> {
  const chapter = ctx.params.get("chapter") ?? "";
  const rows = await api.puzzles(ctx.range, chapter || undefined);
  const chSel = h("select", { "aria-label": "Chapter" },
    h("option", { value: "" }, "All chapters"),
    ...ctx.chapters.map((c) => h("option", { value: c.id, selected: c.id === chapter }, `${c.id.toUpperCase()} · ${c.title}`)),
  );
  chSel.addEventListener("change", () => ctx.setParams({ chapter: chSel.value }));
  ctx.actions.append(chSel);

  const top = rows.slice().sort((a, b) => b.hints + b.freeHints - (a.hints + a.freeHints)).slice(0, 12).filter((r) => r.hints + r.freeHints > 0);
  const chart = chartCard({
    title: "Where players ask for hints", sub: "the puzzles with the most hint levels opened", kind: "bar", horizontal: true, stacked: true,
    labels: top.map((r) => `${r.chapter} · ${r.puzzle}`), labelHead: "Puzzle",
    series: [
      { label: "Paid with incense", data: top.map((r) => r.hints), color: 1 },
      { label: "Free", data: top.map((r) => r.freeHints), color: 2 },
    ],
    height: Math.max(160, top.length * 30 + 60),
  });
  ctx.onCleanup(() => chart.destroy());

  const rate = (r: PuzzleStat) => (r.opened ? r.solved / r.opened : -1);
  const cols: Col<PuzzleStat>[] = [
    { key: "puzzle", label: "Puzzle", cell: (r) => h("span", null, h("small", { class: "muted" }, `${r.chapter} · `), h("span", { class: "mono" }, r.puzzle)), sort: (r) => `${r.chapter}/${r.puzzle}` },
    { key: "opened", label: "Opened", num: true, cell: (r) => fmtInt(r.opened), sort: (r) => r.opened, title: "players who opened it" },
    { key: "solved", label: "Solved", num: true, cell: (r) => fmtInt(r.solved), sort: (r) => r.solved, title: "players who solved it" },
    { key: "rate", label: "Solve rate", num: true, cell: (r) => fmtPct(r.solved, r.opened), sort: rate },
    { key: "wrong", label: "Wrong tries", num: true, cell: (r) => fmtInt(r.wrong), sort: (r) => r.wrong },
    { key: "hints", label: "Hints", num: true, cell: (r) => `${fmtInt(r.hints)} + ${fmtInt(r.freeHints)} free`, sort: (r) => r.hints + r.freeHints },
    { key: "time", label: "Median time to solve", num: true, cell: (r) => (r.medianSolveSec === null ? "—" : fmtDuration(r.medianSolveSec * 1000)), sort: (r) => r.medianSolveSec ?? -1 },
  ];
  ctx.root.replaceChildren(
    top.length ? chart.el : notice("info", "No hints were used in this range."),
    h("section", { class: "card" },
      h("header", { class: "card-head" }, h("h3", null, "Every puzzle"), h("p", { class: "muted small" }, "Sort by solve rate or wrong tries to find the hard ones.")),
      table(cols, rows, { sortBy: { key: "wrong", dir: "desc" }, empty: "No puzzle was opened in this range." }),
    ),
  );
}

// ---- errors ----

export async function errors(ctx: Ctx): Promise<void> {
  const [rows, s] = await Promise.all([api.errors(ctx.range), api.series(ctx.range)]);
  const chart = chartCard({
    title: "Errors over time", sub: s.bucket === "hour" ? "per hour" : "per day", kind: "bar",
    labels: s.points.map((p) => fmtBucket(p.t, s.bucket)), labelHead: s.bucket === "hour" ? "Hour" : "Day",
    series: [{ label: "Errors", data: s.points.map((p) => p.errors), color: "critical" }],
    height: 200,
  });
  ctx.onCleanup(() => chart.destroy());
  const now = new Date();
  const cols: Col<ErrorGroup>[] = [
    { key: "msg", label: "Message", cell: (r) => h("span", { class: "err-msg" }, icon("alert"), h("span", null, r.message || "(no message)", r.where ? h("small", { class: "muted block mono" }, r.where) : null)), sort: (r) => r.message },
    { key: "count", label: "Times", num: true, cell: (r) => fmtInt(r.count), sort: (r) => r.count },
    { key: "sessions", label: "Sessions", num: true, cell: (r) => fmtInt(r.sessions), sort: (r) => r.sessions },
    { key: "last", label: "Last seen", cell: (r) => h("span", { title: fmtWhen(r.last, ctx.tz, true) }, fmtAgo(r.last, now)), sort: (r) => r.last },
    { key: "first", label: "First seen", cell: (r) => fmtWhen(r.first, ctx.tz), sort: (r) => r.first },
    { key: "where", label: "Last place", cell: (r) => [r.chapter, r.scene].filter(Boolean).join(" · ") || "—" },
    { key: "ver", label: "Version", cell: (r) => h("span", { class: "mono" }, r.version || "—") },
  ];
  ctx.root.replaceChildren(
    chart.el,
    h("section", { class: "card" },
      h("header", { class: "card-head" }, h("h3", null, "Errors by message"), h("p", { class: "muted small" }, "The same message from the same place counts as one error.")),
      table(cols, rows, { sortBy: { key: "count", dir: "desc" }, empty: "No errors in this range." }),
    ),
  );
}
