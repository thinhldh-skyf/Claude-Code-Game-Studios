// System pages: the server's recent log lines, and (admins only) the audit log.
import { api } from "../api";
import type { Ctx } from "../ctx";
import { h, icon, jsonBrief, showJson, table, type Col } from "../dom";
import { fmtAgo, fmtWhen } from "../format";
import type { AuditEntry, LogLine } from "../types";
import { logRow } from "./realtime";

const LEVELS = ["debug", "info", "warn", "error"];

export async function logs(ctx: Ctx): Promise<void> {
  const level = ctx.params.get("level") ?? "info";
  const q = ctx.params.get("q") ?? "";
  const limit = ctx.dash.pageSize || 50;
  const lvlSel = h("select", { "aria-label": "Lowest level" }, ...LEVELS.map((l) => h("option", { value: l, selected: l === level }, l)));
  const qIn = h("input", { type: "search", value: q, placeholder: "Text in the line", "aria-label": "Text in the line", maxlength: 200 });
  const form = h("form", { class: "row gap-s", role: "search" }, lvlSel, qIn, h("button", { type: "submit", class: "btn sm" }, icon("search"), "Filter"));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    ctx.setParams({ level: lvlSel.value, q: qIn.value });
  });
  lvlSel.addEventListener("change", () => ctx.setParams({ level: lvlSel.value, q: qIn.value }));
  ctx.actions.append(form, h("a", { class: "btn sm", href: `#/realtime?level=${encodeURIComponent(level)}&q=${encodeURIComponent(q)}` }, icon("live"), "Follow live"));

  const list = h("ol", { class: "feed logs", "aria-label": "Log lines, newest first" });
  const more = h("button", { type: "button", class: "btn sm" }, "Older lines");
  let kept = 0;
  const load = async (before?: number) => {
    more.disabled = true;
    const r = await api.logs({ level, q: q || undefined, limit, before });
    kept = r.kept;
    for (const l of r.lines) list.append(logRow(l, ctx.tz));
    const last: LogLine | undefined = r.lines[r.lines.length - 1];
    more.hidden = r.lines.length < limit || !last;
    more.disabled = false;
    more.onclick = () => void load(last?.seq);
    if (!list.childElementCount) list.append(h("li", { class: "muted feed-empty" }, "No lines match."));
  };
  await load();
  ctx.root.replaceChildren(
    h("p", { class: "muted small" }, `The server keeps its last ${kept.toLocaleString("en-US")} log lines in memory (dashboard.logBufferLines); a restart clears them.`),
    h("section", { class: "card" }, list, h("div", { class: "row center" }, more)),
  );
}

const ACTIONS: Record<string, string> = {
  login: "Signed in", login_failed: "Wrong password", logout: "Signed out", password: "Changed own password", password_failed: "Wrong current password",
  bootstrap: "First admin created", config_set: "Changed a setting", config_reset: "Reset a setting", save_delete: "Deleted a save",
  chapter_unlock: "Unlocked a chapter", progress_reset: "Reset progress", admin_create: "Added an admin", admin_update: "Changed an admin",
};

export async function audit(ctx: Ctx): Promise<void> {
  const limit = ctx.dash.pageSize || 50;
  const before = Number(ctx.params.get("before")) || undefined;
  const rows = await api.audit({ limit, before });
  const now = new Date();
  const diff = (r: AuditEntry) => {
    if (r.before === undefined && r.after === undefined) return "";
    return h("button", { type: "button", class: "link mono", onclick: () => showJson(`${r.action} · ${r.target}`, { before: r.before ?? null, after: r.after ?? null }) },
      [r.before !== undefined ? jsonBrief(r.before, 40) : "", r.after !== undefined ? jsonBrief(r.after, 40) : ""].filter(Boolean).join(" → "));
  };
  const cols: Col<AuditEntry>[] = [
    { key: "at", label: "When", cell: (r) => h("span", { title: fmtWhen(r.at, ctx.tz, true) }, fmtWhen(r.at, ctx.tz), h("small", { class: "muted block" }, fmtAgo(r.at, now))) },
    { key: "who", label: "Admin", cell: (r) => r.adminName || "—" },
    {
      key: "action", label: "Action", cell: (r) => h("span", { class: `chip ${r.action.endsWith("_failed") ? "critical" : ""}` },
        r.action.endsWith("_failed") ? icon("alert") : null, ACTIONS[r.action] ?? r.action),
    },
    { key: "target", label: "Target", cell: (r) => h("span", { class: "mono break" }, r.target) },
    { key: "change", label: "Before → after", cell: diff },
    { key: "ip", label: "From", cell: (r) => h("span", { class: "mono" }, r.ip) },
  ];
  const last = rows[rows.length - 1];
  ctx.root.replaceChildren(
    h("section", { class: "card" },
      table(cols, rows, { empty: "Nothing logged yet." }),
      h("nav", { class: "pager", "aria-label": "Pages" },
        before ? h("a", { class: "btn sm", href: "#/audit" }, icon("left"), "Newest") : null,
        rows.length === limit && last ? h("button", { type: "button", class: "btn sm", onclick: () => ctx.setParams({ before: String(last.id) }) }, "Older", icon("right")) : null,
      ),
    ),
  );
}
