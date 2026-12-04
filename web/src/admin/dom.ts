// Small DOM helpers for the admin. Everything a player or the server sent is put on the
// page as text (textContent / attributes), never as HTML: event data, error messages
// and log lines come from players' browsers and must not run as markup.

export type Child = Node | string | number | null | undefined | false | Child[];
type Handler = (e: Event) => void;
export type Attrs = Record<string, string | number | boolean | Handler | null | undefined>;

const PROPS = new Set(["value", "checked", "disabled", "hidden", "selected", "open", "indeterminate"]);

/** Builds an element: h("button", { class: "btn", onclick: fn }, "Save"). */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false && !PROPS.has(k)) continue;
      if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v as Handler);
      else if (PROPS.has(k)) (el as unknown as Record<string, unknown>)[k] = v;
      else el.setAttribute(k, v === true ? "" : String(v));
    }
  }
  append(el, children);
  return el;
}

export function append(el: Node, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
}

/** An inline SVG icon from the sprite in admin.html. */
export function icon(name: string, label?: string): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "icon");
  if (label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
  } else svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.appendChild(use);
  return svg;
}

export function clear(el: Element): void {
  el.replaceChildren();
}

/** A message block: info, warn or error, with an icon so it isn't colour alone. */
export function notice(kind: "info" | "warn" | "error", ...body: Child[]): HTMLElement {
  const iconName = kind === "error" ? "alert" : kind === "warn" ? "warn" : "info";
  return h("div", { class: `notice ${kind}`, role: kind === "error" ? "alert" : "status" }, icon(iconName), h("div", null, ...body));
}

export function loading(label = "Loading…"): HTMLElement {
  return h("div", { class: "loading", role: "status" }, h("span", { class: "spin", "aria-hidden": "true" }), label);
}

// ---- tables ----

export interface Col<T> {
  key: string;
  label: string;
  /** The cell's content. */
  cell: (row: T) => Child;
  /** The value sorted by; columns without one can't be sorted. */
  sort?: (row: T) => number | string;
  num?: boolean;
  title?: string;
}

export interface TableOpts<T> {
  empty?: string;
  /** Initial sort: column key and direction. */
  sortBy?: { key: string; dir: "asc" | "desc" };
  /** Makes each row open something (keyboard and mouse); the label names the action. */
  onRow?: (row: T) => void;
  rowLabel?: (row: T) => string;
  caption?: string;
  rowClass?: (row: T) => string | undefined;
}

/** A table whose sortable headers are buttons; it scrolls inside its own frame on narrow screens. */
export function table<T>(cols: Col<T>[], rows: T[], opts: TableOpts<T> = {}): HTMLElement {
  let sort = opts.sortBy ?? null;
  const tbl = h("table", { class: "tbl" });
  const wrap = h("div", { class: "tbl-wrap" }, tbl);

  const render = () => {
    clear(tbl);
    if (opts.caption) tbl.appendChild(h("caption", { class: "sr-only" }, opts.caption));
    const headRow = h("tr");
    for (const c of cols) {
      const th = h("th", { scope: "col", class: c.num ? "num" : undefined, title: c.title });
      if (c.sort) {
        const active = sort?.key === c.key;
        th.setAttribute("aria-sort", active ? (sort!.dir === "asc" ? "ascending" : "descending") : "none");
        th.appendChild(
          h("button", {
            type: "button",
            class: "sort",
            onclick: () => {
              sort = { key: c.key, dir: active && sort!.dir === "desc" ? "asc" : "desc" };
              render();
            },
          }, c.label, h("span", { class: "sort-mark", "aria-hidden": "true" }, active ? (sort!.dir === "asc" ? "▲" : "▼") : "↕")),
        );
      } else th.textContent = c.label;
      headRow.appendChild(th);
    }
    tbl.appendChild(h("thead", null, headRow));
    const body = h("tbody");
    let list = rows.slice();
    const sc = sort && cols.find((c) => c.key === sort!.key);
    if (sc?.sort) {
      const f = sc.sort;
      const dir = sort!.dir === "asc" ? 1 : -1;
      list.sort((a, b) => {
        const x = f(a), y = f(b);
        return (x < y ? -1 : x > y ? 1 : 0) * dir;
      });
    }
    if (!list.length) {
      body.appendChild(h("tr", null, h("td", { colspan: cols.length, class: "empty" }, opts.empty ?? "Nothing here yet.")));
    }
    for (const r of list) {
      const tr = h("tr", { class: opts.rowClass?.(r) });
      cols.forEach((c, i) => {
        const td = h("td", { class: c.num ? "num" : undefined });
        if (i === 0 && opts.onRow) {
          td.appendChild(h("button", { type: "button", class: "row-link", "aria-label": opts.rowLabel?.(r), onclick: () => opts.onRow!(r) }, c.cell(r)));
        } else append(td, [c.cell(r)]);
        tr.appendChild(td);
      });
      if (opts.onRow) {
        tr.classList.add("clickable");
        tr.addEventListener("click", (e) => {
          if ((e.target as Element).closest("button, a, input, select")) return;
          opts.onRow!(r);
        });
      }
      body.appendChild(tr);
    }
    tbl.appendChild(body);
  };
  render();
  return wrap;
}

/** Prev / next controls for an offset-paged table. */
export function pager(offset: number, limit: number, total: number, go: (offset: number) => void): HTMLElement {
  const from = total ? offset + 1 : 0;
  const to = Math.min(offset + limit, total);
  return h("nav", { class: "pager", "aria-label": "Pages" },
    h("span", { class: "muted" }, `${from}–${to} of ${total.toLocaleString("en-US")}`),
    h("button", { type: "button", class: "btn sm", disabled: offset <= 0, onclick: () => go(Math.max(0, offset - limit)) }, icon("left"), "Previous"),
    h("button", { type: "button", class: "btn sm", disabled: to >= total, onclick: () => go(offset + limit) }, "Next", icon("right")),
  );
}

// ---- dialogs and toasts ----

/** Opens a modal dialog; resolves with the button value it was closed with ("" for Esc). */
export function dialog(title: string, body: Child[], buttons: { label: string; value: string; kind?: "primary" | "danger" }[], wide = false): Promise<string> {
  return new Promise((resolve) => {
    const dlg = h("dialog", { class: wide ? "dlg wide" : "dlg", "aria-labelledby": "dlg-title" });
    const form = h("form", { method: "dialog" },
      h("header", null,
        h("h2", { id: "dlg-title" }, title),
        h("button", { type: "submit", value: "", class: "icon-btn", "aria-label": "Close", formnovalidate: true }, icon("x")),
      ),
      h("div", { class: "dlg-body" }, ...body),
      h("footer", null, ...buttons.map((b) => h("button", { type: "submit", value: b.value, class: `btn ${b.kind ?? ""}` }, b.label))),
    );
    dlg.appendChild(form);
    dlg.addEventListener("close", () => {
      resolve(dlg.returnValue);
      dlg.remove();
    });
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}

/** Asks before an action that can't be undone from here. */
export async function confirmAction(title: string, message: Child[], action: string, danger = true): Promise<boolean> {
  const v = await dialog(title, message, [
    { label: "Cancel", value: "" },
    { label: action, value: "ok", kind: danger ? "danger" : "primary" },
  ]);
  return v === "ok";
}

/** Shows JSON in a dialog, read-only. */
export function showJson(title: string, value: unknown): void {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  void dialog(title, [h("pre", { class: "json", tabindex: 0 }, text)], [
    { label: "Copy", value: "copy" },
    { label: "Close", value: "", kind: "primary" },
  ], true).then((v) => {
    if (v === "copy") void navigator.clipboard?.writeText(text).then(() => toast("Copied."));
  });
}

/** A short message in the corner, read out by screen readers. */
export function toast(message: string, kind: "ok" | "error" = "ok"): void {
  let region = document.getElementById("toasts");
  if (!region) {
    region = h("div", { id: "toasts", class: "toasts", role: "status", "aria-live": "polite" });
    document.body.appendChild(region);
  }
  const t = h("div", { class: `toast ${kind}` }, icon(kind === "ok" ? "check" : "alert"), message);
  region.appendChild(t);
  setTimeout(() => t.remove(), kind === "ok" ? 3500 : 7000);
}

/** Short JSON for a table cell. */
export function jsonBrief(v: unknown, max = 80): string {
  if (v === undefined || v === null) return "";
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}
