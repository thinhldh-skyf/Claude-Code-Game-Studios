// Realtime: a Server-Sent Events stream from /api/admin/live. Every
// dashboard.liveTickMs it brings the "playing now" counters, the play events stored
// since the last tick and the new server log lines. The chart reaches back
// dashboard.liveChartMinutes; the feeds keep dashboard.liveFeedRows rows.
import { api, liveUrl, type ApiError } from "../api";
import { chartCard } from "../charts";
import type { Ctx } from "../ctx";
import { h, icon, jsonBrief } from "../dom";
import { fmtInt, fmtWhen, shortId } from "../format";
import type { LiveTick, LogLine, PlayEvent } from "../types";

const LEVELS = ["debug", "info", "warn", "error"];

export function eventRow(e: PlayEvent, tz: string, seconds = true): HTMLElement {
  const where = [e.chapter, e.scene, e.puzzle].filter(Boolean).join(" · ");
  return h("li", { class: `feed-row ev-${e.type.replace(/[^a-z_]/gi, "")}` },
    h("time", { datetime: e.at }, fmtWhen(e.at, tz, seconds).slice(11)),
    h("span", { class: `chip ${e.type === "error" ? "critical" : ""}` }, e.type === "error" ? icon("alert") : null, e.type),
    h("a", { href: `#/players/${encodeURIComponent(e.player)}`, title: e.player, class: "mono" }, shortId(e.player)),
    h("span", { class: "feed-where" }, where),
    h("span", { class: "feed-data mono" }, jsonBrief(e.data, 120)),
  );
}

export function logRow(l: LogLine, tz: string): HTMLElement {
  const attrs = Object.entries(l.attrs ?? {}).map(([k, v]) => `${k}=${v}`).join(" ");
  const lvl = l.level.toLowerCase();
  return h("li", { class: `feed-row log-${lvl}` },
    h("time", { datetime: l.at }, fmtWhen(l.at, tz, true).slice(11)),
    h("span", { class: `chip lvl-${lvl}` }, lvl === "error" ? icon("alert") : lvl === "warn" ? icon("warn") : null, l.level),
    h("span", { class: "feed-msg" }, l.msg),
    h("span", { class: "feed-data mono" }, attrs),
  );
}

export function realtime(ctx: Ctx): void {
  const tickMs = ctx.dash.liveTickMs || 5000;
  const keepTicks = Math.max(2, Math.round(((ctx.dash.liveChartMinutes || 10) * 60000) / tickMs));
  const feedRows = ctx.dash.liveFeedRows || 200;
  const level = ctx.params.get("level") ?? "info";
  const q = ctx.params.get("q") ?? "";

  const status = h("span", { class: "conn", role: "status" }, h("span", { class: "dot" }), "Connecting…");
  const setStatus = (kind: "ok" | "wait" | "off", text: string) => {
    status.className = `conn ${kind}`;
    status.lastChild!.textContent = text;
  };
  let paused = false;
  const pauseBtn = h("button", { type: "button", class: "btn sm", "aria-pressed": "false" }, icon("pause"), "Pause");
  pauseBtn.addEventListener("click", () => {
    paused = !paused;
    pauseBtn.setAttribute("aria-pressed", String(paused));
    pauseBtn.replaceChildren(icon(paused ? "play" : "pause"), paused ? "Resume" : "Pause");
  });
  ctx.actions.append(status, pauseBtn);

  const num = (label: string, kind = "") => {
    const v = h("span", { class: "tile-value" }, "–");
    return { el: h("div", { class: `tile ${kind}` }, h("span", { class: "tile-label" }, kind === "live" ? h("span", { class: "pulse", "aria-hidden": "true" }) : null, label), v), v };
  };
  const nSessions = num("Sessions playing", "live");
  const nPlayers = num("Players");
  const nEvents = num("Events / min");
  const nErrors = num("Errors / min");
  const windowNote = h("p", { class: "muted small" });

  const labels: string[] = [];
  const sSessions: number[] = [];
  const sPlayers: number[] = [];
  const chart = chartCard({
    title: "Playing now", sub: `last ${ctx.dash.liveChartMinutes || 10} min, one point every ${tickMs / 1000}s`, kind: "line", labels: [], labelHead: "Time",
    series: [{ label: "Sessions", data: [], color: 1 }, { label: "Players", data: [], color: 2 }],
    height: 220,
  });
  ctx.onCleanup(() => chart.destroy());

  const events = h("ol", { class: "feed", "aria-label": "Play events, newest first" });
  const logs = h("ol", { class: "feed", "aria-label": "Server log lines, newest first" });
  const tickErr = h("div");

  const lvlSel = h("select", { "aria-label": "Lowest log level" }, ...LEVELS.map((l) => h("option", { value: l, selected: l === level }, l)));
  const qIn = h("input", { type: "search", placeholder: "Filter log lines", value: q, "aria-label": "Filter log lines", maxlength: 200 });
  lvlSel.addEventListener("change", () => ctx.setParams({ level: lvlSel.value }));
  qIn.addEventListener("change", () => ctx.setParams({ q: qIn.value }));

  ctx.root.replaceChildren(
    h("div", { class: "tiles" }, nSessions.el, nPlayers.el, nEvents.el, nErrors.el),
    windowNote,
    tickErr,
    chart.el,
    h("div", { class: "grid-2 feeds" },
      h("section", { class: "card" }, h("header", { class: "card-head" }, h("h3", null, "Play events")), events),
      h("section", { class: "card" },
        h("header", { class: "card-head" }, h("h3", null, "Server log"), h("div", { class: "card-actions" }, lvlSel, qIn)),
        logs,
      ),
    ),
  );

  const prepend = (list: HTMLElement, rows: HTMLElement[]) => {
    for (const r of rows) list.prepend(r);
    while (list.childElementCount > feedRows) list.lastElementChild!.remove();
  };

  const es = new EventSource(liveUrl(level, q), { withCredentials: true });
  ctx.onCleanup(() => es.close());
  es.addEventListener("open", () => setStatus("ok", "Live"));
  es.addEventListener("error", () => {
    if (es.readyState !== EventSource.CLOSED) {
      setStatus("wait", "Reconnecting…");
      return;
    }
    // The browser gives up on a non-stream answer, such as a 401 once the session has
    // expired; find out which, so an expired session goes back to sign-in.
    setStatus("off", "Disconnected");
    api.me().catch((e: ApiError) => {
      if (e.status === 401) location.reload();
    });
  });
  es.addEventListener("signedout", () => {
    es.close();
    setStatus("off", "Signed out");
    location.reload();
  });
  es.addEventListener("tick", (m) => {
    const t = JSON.parse((m as MessageEvent).data) as LiveTick;
    setStatus("ok", "Live");
    nSessions.v.textContent = fmtInt(t.now.sessions);
    nPlayers.v.textContent = fmtInt(t.now.players);
    nEvents.v.textContent = fmtInt(t.now.eventsPerMinute);
    nErrors.v.textContent = fmtInt(t.now.errorsPerMinute);
    nErrors.el.classList.toggle("critical", t.now.errorsPerMinute > 0);
    windowNote.textContent = `"Playing now" counts sessions heard from in the last ${t.liveWindowSec}s. Updated ${fmtWhen(t.at, ctx.tz, true).slice(11)}.`;
    tickErr.replaceChildren(...(t.error ? [h("div", { class: "notice error", role: "alert" }, icon("alert"), h("div", null, `This update failed: ${t.error}. The next one will try again.`))] : []));

    labels.push(fmtWhen(t.at, ctx.tz, true).slice(11));
    sSessions.push(t.now.sessions);
    sPlayers.push(t.now.players);
    while (labels.length > keepTicks) {
      labels.shift();
      sSessions.shift();
      sPlayers.shift();
    }
    chart.update(labels.slice(), [sSessions.slice(), sPlayers.slice()]);
    if (paused) return;
    // events and logs come oldest first; the feeds show newest on top
    prepend(events, t.events.map((e) => eventRow(e, ctx.tz)));
    prepend(logs, t.logs.map((l) => logRow(l, ctx.tz)));
    const placeholder = events.querySelector(".feed-empty");
    const real = events.querySelector(".feed-row");
    if (!real && !placeholder) events.append(h("li", { class: "muted feed-empty" }, "No events yet. They appear here as players play."));
    else if (real) placeholder?.remove();
  });
}
