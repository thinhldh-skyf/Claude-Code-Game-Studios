// Players, play sessions and save slots. Viewers read; admins can also delete a save,
// unlock a chapter or reset a player's progress (each goes to the audit log).
import { api, ApiError } from "../api";
import type { Ctx } from "../ctx";
import { confirmAction, h, icon, jsonBrief, notice, pager, showJson, table, toast, type Col } from "../dom";
import { fmtAgo, fmtBytes, fmtDuration, fmtInt, fmtWhen, shortId } from "../format";
import type { PlayEvent, PlayerDetail, PlayerRow, PlaySession, SaveRow } from "../types";

const ID_PREFIX = /^[0-9a-fA-F-]{0,36}$/;

function offsetOf(ctx: Ctx): number {
  const n = Number(ctx.params.get("offset") ?? 0);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

function playerLink(id: string): HTMLElement {
  return h("a", { href: `#/players/${encodeURIComponent(id)}`, class: "mono", title: id }, shortId(id));
}

function card(title: string, ...body: (HTMLElement | string | null)[]): HTMLElement {
  return h("section", { class: "card" }, h("header", { class: "card-head" }, h("h3", null, title)), ...body);
}

// ---- players ----

export async function players(ctx: Ctx): Promise<void> {
  if (ctx.sub[0]) return player(ctx, ctx.sub[0]);
  const limit = ctx.dash.pageSize || 50;
  const offset = offsetOf(ctx);
  const idq = ctx.params.get("id") ?? "";
  const search = h("input", { type: "search", value: idq, placeholder: "Player id starts with…", "aria-label": "Find a player by id", class: "mono", maxlength: 36 });
  const form = h("form", { class: "row gap-s", role: "search" }, search, h("button", { type: "submit", class: "btn sm" }, icon("search"), "Find"));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!ID_PREFIX.test(search.value.trim())) {
      toast("A player id has only 0-9, a-f and dashes.", "error");
      return;
    }
    ctx.setParams({ id: search.value.trim(), offset: null });
  });
  ctx.actions.append(form);

  const page = await api.players({ id: idq || undefined, limit, offset });
  const now = new Date();
  const cols: Col<PlayerRow>[] = [
    { key: "id", label: "Player", cell: (r) => h("span", { class: "mono", title: r.id }, shortId(r.id)) },
    { key: "created", label: "First seen", cell: (r) => fmtWhen(r.createdAt, ctx.tz) },
    { key: "last", label: "Last seen", cell: (r) => h("span", { title: fmtWhen(r.lastSeen, ctx.tz, true) }, fmtAgo(r.lastSeen, now)) },
    { key: "locale", label: "Language", cell: (r) => r.locale || "—" },
    { key: "sessions", label: "Sessions", num: true, cell: (r) => fmtInt(r.sessions) },
    { key: "play", label: "Play time", num: true, cell: (r) => fmtDuration(r.playMs) },
    { key: "saves", label: "Saves", num: true, cell: (r) => fmtInt(r.saves) },
    { key: "chapters", label: "Chapters", num: true, cell: (r) => fmtInt(r.chapters) },
  ];
  ctx.root.replaceChildren(
    h("section", { class: "card" },
      table(cols, page.rows, {
        onRow: (r) => ctx.go(`players/${r.id}`),
        rowLabel: (r) => `Open player ${r.id}`,
        empty: idq ? "No player id starts with that." : "No players yet.",
        caption: "Players, newest first",
      }),
      pager(offset, limit, page.total, (o) => ctx.setParams({ offset: String(o) })),
    ),
  );
}

async function player(ctx: Ctx, id: string): Promise<void> {
  let d: PlayerDetail;
  try {
    d = await api.player(id);
  } catch (e) {
    if ((e as ApiError).status === 404) {
      ctx.root.replaceChildren(notice("warn", "No player has this id. ", h("a", { href: "#/players" }, "Back to players.")));
      return;
    }
    throw e;
  }
  const reload = () => ctx.setParams({ r: String(Date.now()) });
  const progress = (d.progress ?? {}) as { chapters?: string[] };
  const unlocked = Array.isArray(progress.chapters) ? progress.chapters : [];

  const facts = h("dl", { class: "facts" },
    ...([
      ["Player id", h("span", { class: "mono break" }, d.id)],
      ["First seen", fmtWhen(d.createdAt, ctx.tz)],
      ["Last seen", `${fmtWhen(d.lastSeen, ctx.tz)} (${fmtAgo(d.lastSeen, new Date())})`],
      ["Language", d.locale || "—"],
      ["Sessions", fmtInt(d.sessions)],
      ["Play time", fmtDuration(d.playMs)],
    ] as [string, Node | string][]).flatMap(([k, v]) => [h("dt", null, k), h("dd", null, v)]),
  );

  const chips = (list: string[], empty: string, title?: (s: string) => string) =>
    list.length ? h("ul", { class: "chips" }, ...list.map((c) => h("li", { class: "chip" }, title ? title(c) : c))) : h("p", { class: "muted" }, empty);

  // admin actions
  let tools: HTMLElement | null = null;
  if (ctx.isAdmin) {
    const locked = ctx.chapters.filter((c) => !unlocked.includes(c.id));
    const sel = h("select", { "aria-label": "Chapter to unlock" }, ...locked.map((c) => h("option", { value: c.id }, `${c.id.toUpperCase()} · ${c.title}${c.playable ? "" : " (preview)"}`)));
    const unlockBtn = h("button", { type: "button", class: "btn sm", disabled: !locked.length }, icon("unlock"), "Unlock");
    unlockBtn.addEventListener("click", async () => {
      const ch = sel.value;
      if (!(await confirmAction("Unlock a chapter", [`Unlock ${ctx.chapterTitle(ch)} for player ${shortId(d.id)}? The game shows it unlocked the next time this player opens it.`], "Unlock", false))) return;
      try {
        await api.unlockChapter(d.id, ch);
        toast(`Unlocked ${ch}.`);
        reload();
      } catch (e) {
        toast((e as Error).message, "error");
      }
    });
    const resetBtn = h("button", { type: "button", class: "btn sm danger" }, icon("reset"), "Reset progress");
    resetBtn.addEventListener("click", async () => {
      const ok = await confirmAction("Reset progress", [
        h("p", null, `Clear unlocked chapters, endings and keepsakes for player ${shortId(d.id)}? Save slots and settings stay. The old values are kept in the audit log.`),
        notice("warn", "The player's browser keeps its own copy of unlocked chapters and sends it back on its next save, so this only fully sticks for a player who has cleared their browser data or plays on a new device."),
      ], "Reset progress");
      if (!ok) return;
      try {
        await api.resetProgress(d.id);
        toast("Progress reset.");
        reload();
      } catch (e) {
        toast((e as Error).message, "error");
      }
    });
    tools = h("section", { class: "card" },
      h("header", { class: "card-head" }, h("h3", null, "Admin actions")),
      h("div", { class: "row gap wrap" },
        h("div", { class: "row gap-s" }, sel, unlockBtn),
        resetBtn,
      ),
      locked.length ? null : h("p", { class: "muted small" }, "Every chapter is already unlocked."),
    );
  }

  ctx.root.replaceChildren(
    h("p", null, h("a", { href: "#/players", class: "back" }, icon("left"), "All players")),
    h("div", { class: "grid-2" },
      card("Player", facts),
      h("div", { class: "stack" },
        card("Unlocked chapters", chips(unlocked, "None stored on the server.", (c) => `${c.toUpperCase()} · ${ctx.chapterTitle(c)}`),
          h("div", { class: "row gap-s" },
            h("button", { type: "button", class: "btn sm ghost", onclick: () => showJson("Progress", d.progress) }, icon("code"), "Progress JSON"),
            h("button", { type: "button", class: "btn sm ghost", onclick: () => showJson("Player settings", d.settings) }, icon("code"), "Settings JSON"),
          )),
        card("Endings", chips(d.endings, "No endings yet.")),
        card("Keepsakes", chips(d.collection, "No keepsakes yet.")),
      ),
    ),
    tools ?? "",
    card("Save slots", savesTable(ctx, d.saveSlots, false, reload)),
    card("Recent sessions", sessionsTable(ctx, d.recentSessions, false),
      h("p", null, h("a", { href: `#/sessions?player=${encodeURIComponent(d.id)}` }, "All sessions of this player →"))),
  );
}

// ---- save slots ----

function savesTable(ctx: Ctx, rows: SaveRow[], withPlayer: boolean, after: () => void): HTMLElement {
  const cols: Col<SaveRow>[] = [
    ...(withPlayer ? [{ key: "player", label: "Player", cell: (r: SaveRow) => playerLink(r.player) }] : []),
    { key: "slot", label: "Slot", num: true, cell: (r) => String(r.slot), sort: (r) => r.slot },
    { key: "label", label: "Label", cell: (r) => r.label || h("span", { class: "muted" }, "untitled") },
    { key: "chapter", label: "Chapter", cell: (r) => (r.chapter ? `${r.chapter.toUpperCase()} · ${ctx.chapterTitle(r.chapter)}` : "—") },
    { key: "updated", label: "Saved", cell: (r) => fmtWhen(r.updatedAt, ctx.tz), sort: (r) => r.updatedAt },
    { key: "size", label: "Size", num: true, cell: (r) => fmtBytes(r.bytes), sort: (r) => r.bytes },
    {
      key: "act", label: "", cell: (r) => h("span", { class: "row gap-s end" },
        h("button", {
          type: "button", class: "btn sm ghost", "aria-label": `View save slot ${r.slot}`,
          onclick: async () => {
            try {
              showJson(`Save slot ${r.slot} · ${shortId(r.player)}`, await api.save(r.player, r.slot));
            } catch (e) {
              toast((e as Error).message, "error");
            }
          },
        }, icon("eye"), "View"),
        ctx.isAdmin
          ? h("button", {
            type: "button", class: "btn sm ghost danger", "aria-label": `Delete save slot ${r.slot}`,
            onclick: async () => {
              if (!(await confirmAction("Delete a save", [`Delete slot ${r.slot} (“${r.label || "untitled"}”) of player ${shortId(r.player)}? A full copy goes to the audit log.`], "Delete save"))) return;
              try {
                await api.deleteSave(r.player, r.slot);
                toast(`Deleted slot ${r.slot}.`);
                after();
              } catch (e) {
                toast((e as Error).message, "error");
              }
            },
          }, icon("trash"), "Delete")
          : null,
      ),
    },
  ];
  return table(cols, rows, { sortBy: { key: "slot", dir: "asc" }, empty: "No save slots." });
}

export async function saves(ctx: Ctx): Promise<void> {
  const limit = ctx.dash.pageSize || 50;
  const offset = offsetOf(ctx);
  const chapter = ctx.params.get("chapter") ?? "";
  const playerId = ctx.params.get("player") ?? "";
  const chSel = h("select", { "aria-label": "Chapter" },
    h("option", { value: "" }, "All chapters"),
    ...ctx.chapters.map((c) => h("option", { value: c.id, selected: c.id === chapter }, `${c.id.toUpperCase()} · ${c.title}`)),
  );
  chSel.addEventListener("change", () => ctx.setParams({ chapter: chSel.value, offset: null }));
  ctx.actions.append(chSel);
  const page = await api.saves({ player: playerId || undefined, chapter: chapter || undefined, limit, offset });
  ctx.root.replaceChildren(
    playerId ? notice("info", "Only player ", playerLink(playerId), ". ", h("a", { href: "#/saves" }, "Show everyone's.")) : "",
    h("section", { class: "card" },
      savesTable(ctx, page.rows, true, () => ctx.setParams({ r: String(Date.now()) })),
      pager(offset, limit, page.total, (o) => ctx.setParams({ offset: String(o) })),
    ),
  );
}

// ---- sessions ----

function sessionsTable(ctx: Ctx, rows: PlaySession[], withPlayer: boolean): HTMLElement {
  const cols: Col<PlaySession>[] = [
    { key: "id", label: "Session", cell: (r) => h("span", { class: "mono", title: r.id }, shortId(r.id)) },
    ...(withPlayer ? [{ key: "player", label: "Player", cell: (r: PlaySession) => playerLink(r.player) }] : []),
    { key: "started", label: "Started", cell: (r) => fmtWhen(r.started, ctx.tz) },
    { key: "active", label: "Active time", num: true, cell: (r) => fmtDuration(r.activeMs) },
    { key: "events", label: "Events", num: true, cell: (r) => fmtInt(r.events) },
    { key: "device", label: "Device", cell: (r) => [r.device, r.viewport].filter(Boolean).join(" · ") || "—" },
    { key: "locale", label: "Lang", cell: (r) => r.locale || "—" },
    { key: "ver", label: "Version", cell: (r) => h("span", { class: "mono" }, r.version || "—") },
    { key: "end", label: "Ended", cell: (r) => (r.ended ? fmtWhen(r.ended, ctx.tz) : h("span", { class: "muted" }, "no close")) },
  ];
  return table(cols, rows, {
    onRow: (r) => ctx.go(`sessions/${r.id}`),
    rowLabel: (r) => `Open session ${r.id}`,
    empty: "No sessions.",
  });
}

export async function sessions(ctx: Ctx): Promise<void> {
  if (ctx.sub[0]) return sessionDetail(ctx, ctx.sub[0]);
  const limit = ctx.dash.pageSize || 50;
  const offset = offsetOf(ctx);
  const playerId = ctx.params.get("player") ?? "";
  const page = await api.sessions({ ...ctx.range, player: playerId || undefined, limit, offset });
  ctx.root.replaceChildren(
    playerId ? notice("info", "Only player ", playerLink(playerId), ". ", h("a", { href: "#/sessions" }, "Show everyone's.")) : "",
    h("section", { class: "card" },
      sessionsTable(ctx, page.rows, true),
      pager(offset, limit, page.total, (o) => ctx.setParams({ offset: String(o) })),
    ),
  );
}

async function sessionDetail(ctx: Ctx, id: string): Promise<void> {
  const evs = await api.sessionEvents(id);
  const types = [...new Set(evs.map((e) => e.type))].sort();
  const want = ctx.params.get("type") ?? "";
  const sel = h("select", { "aria-label": "Event type" }, h("option", { value: "" }, "All events"), ...types.map((t) => h("option", { value: t, selected: t === want }, t)));
  sel.addEventListener("change", () => ctx.setParams({ type: sel.value }));
  ctx.actions.append(sel);
  const shown = want ? evs.filter((e) => e.type === want) : evs;
  const t0 = evs.length ? new Date(evs[0].at).getTime() : 0;
  const cols: Col<PlayEvent>[] = [
    { key: "t", label: "+Time", num: true, cell: (e) => h("span", { class: "mono", title: fmtWhen(e.at, ctx.tz, true) }, fmtDuration(new Date(e.at).getTime() - t0)) },
    { key: "type", label: "Event", cell: (e) => h("span", { class: `chip ${e.type === "error" ? "critical" : ""}` }, e.type === "error" ? icon("alert") : null, e.type) },
    { key: "where", label: "Where", cell: (e) => [e.chapter, e.scene, e.puzzle].filter(Boolean).join(" · ") || "—" },
    {
      key: "data", label: "Data", cell: (e) => e.data === undefined || e.data === null ? "" :
        h("button", { type: "button", class: "link mono", onclick: () => showJson(`${e.type} #${e.id}`, e.data) }, jsonBrief(e.data, 90)),
    },
  ];
  const player = evs[0]?.player;
  const max = ctx.dash.sessionEventsMax || 2000;
  ctx.root.replaceChildren(
    h("p", null, h("a", { href: "#/sessions", class: "back" }, icon("left"), "All sessions")),
    h("section", { class: "card" },
      h("dl", { class: "facts" },
        h("dt", null, "Session"), h("dd", { class: "mono break" }, id),
        h("dt", null, "Player"), h("dd", null, player ? playerLink(player) : "—"),
        h("dt", null, "Events"), h("dd", null, `${fmtInt(evs.length)}${evs.length >= max ? ` (the first ${max}; dashboard.sessionEventsMax)` : ""}`),
        h("dt", null, "Span"), h("dd", null, evs.length ? `${fmtWhen(evs[0].at, ctx.tz, true)} → ${fmtWhen(evs[evs.length - 1].at, ctx.tz, true)}` : "—"),
      ),
    ),
    h("section", { class: "card" }, h("header", { class: "card-head" }, h("h3", null, "Timeline")), table(cols, shown, { empty: "This session sent no events." })),
  );
}
