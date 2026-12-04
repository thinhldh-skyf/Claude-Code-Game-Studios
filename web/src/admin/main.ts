// The admin site at /admin: sign-in, then a shell with the page list on the left (a
// drawer on phones), the page header with the date range, and the page itself.
// Pages live at #/<page>[/<sub>…]?from=…&to=…&tz=…, so a link copied from the
// address bar opens the same view.
import "./admin.css";
import { api, ApiError, setSignedOutHandler } from "./api";
import type { ChapterInfo, Ctx, PageDef } from "./ctx";
import { clear, h, icon, notice, loading } from "./dom";
import { isDate, lastDays, rangeProblem, todayIn } from "./format";
import type { Me } from "./types";
import { PAGES } from "./pages";
import { changeOwnPassword } from "./pages/accounts";

const app = document.getElementById("app")!;
const THEME_KEY = "hn.admin.theme";

// ---- theme ----

type Theme = "auto" | "light" | "dark";

function readTheme(): Theme {
  try {
    const t = localStorage.getItem(THEME_KEY);
    return t === "light" || t === "dark" ? t : "auto";
  } catch {
    return "auto";
  }
}

function applyTheme(t: Theme): void {
  if (t === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem(THEME_KEY, t);
  } catch {
    // private mode: the choice lasts for this page only
  }
  window.dispatchEvent(new Event("hn-admin-theme"));
}

matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (readTheme() === "auto") window.dispatchEvent(new Event("hn-admin-theme"));
});
applyTheme(readTheme());

// ---- sign-in ----

function signIn(message?: string): void {
  stopPage();
  document.title = "Sign in · Hình Nhân admin";
  const user = h("input", { id: "user", name: "username", autocomplete: "username", required: true, autocapitalize: "off", spellcheck: "false" });
  const pass = h("input", { id: "pass", name: "password", type: "password", autocomplete: "current-password", required: true });
  const err = h("div", { class: "form-error", role: "alert" }, message ?? "");
  const btn = h("button", { type: "submit", class: "btn primary block" }, "Sign in");
  const form = h("form", { class: "signin-card card", "aria-labelledby": "signin-title" },
    h("div", { class: "brand big" }, h("span", { class: "seal", "aria-hidden": "true" }, "人"), h("span", null, "Hình Nhân")),
    h("h1", { id: "signin-title" }, "Admin sign-in"),
    h("label", { for: "user" }, "Username"), user,
    h("label", { for: "pass" }, "Password"), pass,
    err, btn,
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    btn.disabled = true;
    err.textContent = "";
    try {
      const me = await api.login(user.value, pass.value);
      pass.value = "";
      await start(me);
    } catch (x) {
      const a = x as ApiError;
      err.textContent =
        a.status === 401 ? "Wrong username or password."
        : a.status === 429 ? `Too many wrong tries. Try again in ${Math.ceil((a.retryAfter ?? 60) / 60)} min.`
        : a.status === 503 ? "The database is off, and the admin needs it. Start Postgres and the server's DATABASE_URL."
        : a.message;
      btn.disabled = false;
      pass.focus();
      pass.select();
    }
  });
  clear(app);
  app.className = "signin";
  app.append(form);
  user.focus();
}

// ---- shell ----

interface Shell {
  me: Me;
  dash: Record<string, number>;
  chapters: ChapterInfo[];
}

let shell: Shell | null = null;
let cleanups: (() => void)[] = [];
let renderSeq = 0;

function stopPage(): void {
  for (const f of cleanups.splice(0)) {
    try {
      f();
    } catch (e) {
      console.error(e);
    }
  }
}

async function loadChapters(): Promise<ChapterInfo[]> {
  try {
    const [game, en] = await Promise.all([
      fetch("/content/game.json").then((r) => r.json()),
      fetch("/content/i18n/en.json").then((r) => r.json()).catch(() => ({})),
    ]);
    type C = { id: string; order: number; titleKey: string; playable: boolean };
    return (game.chapters as C[]).map((c) => ({ id: c.id, order: c.order, playable: c.playable, title: (en as Record<string, string>)[c.titleKey] ?? c.id }));
  } catch {
    return [];
  }
}

async function start(me: Me): Promise<void> {
  clear(app);
  app.className = "";
  app.append(loading("Opening the admin…"));
  let dash: Record<string, number> = {};
  try {
    const cfg = await api.config();
    const g = cfg.groups.find((x) => x.id === "dashboard");
    for (const s of g?.settings ?? []) dash[s.key] = Number(s.value);
  } catch (e) {
    clear(app);
    app.append(notice("error", "Could not read the settings: ", (e as Error).message));
    return;
  }
  shell = { me, dash, chapters: await loadChapters() };
  window.removeEventListener("hashchange", route);
  window.addEventListener("hashchange", route);
  if (!location.hash || location.hash === "#" || location.hash === "#/") history.replaceState(null, "", "#/overview");
  route();
}

function parseHash(): { page: string; sub: string[]; params: URLSearchParams } {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
  return { page: parts[0] ?? "overview", sub: parts.slice(1), params: new URLSearchParams(query) };
}

function hashFor(path: string, params?: Record<string, string> | URLSearchParams): string {
  const q = params ? new URLSearchParams(params).toString() : "";
  return `#/${path.replace(/^\//, "")}${q ? "?" + q : ""}`;
}

function navItem(p: PageDef, current: string): HTMLElement {
  const keep = new URLSearchParams();
  const cur = parseHash().params;
  for (const k of ["from", "to", "tz"]) if (cur.get(k)) keep.set(k, cur.get(k)!);
  return h("li", null, h("a", { href: hashFor(p.id, keep), "aria-current": p.id === current ? "page" : undefined }, icon(p.icon), h("span", null, p.label)));
}

function route(): void {
  if (!shell) return;
  stopPage();
  const seq = ++renderSeq;
  const { me, dash, chapters } = shell;
  const isAdmin = me.role === "admin";
  const { page: pageId, sub, params } = parseHash();
  const visible = PAGES.filter((p) => isAdmin || !p.adminOnly);
  const page = visible.find((p) => p.id === pageId) ?? null;

  // the range: ?from/?to/?tz, or the last dashboard.defaultRangeDays days in the browser's zone
  const tz = params.get("tz") || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const today = todayIn(tz, new Date());
  const def = lastDays(dash.defaultRangeDays || 7, today);
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const range = isDate(from) && isDate(to) && !rangeProblem(from, to, dash.maxRangeDays || 366) ? { from, to, tz } : { ...def, tz };

  // nav
  const groups = new Map<string, PageDef[]>();
  for (const p of visible) groups.set(p.group, [...(groups.get(p.group) ?? []), p]);
  const nav = h("nav", { class: "side", id: "side", "aria-label": "Admin pages" },
    h("a", { class: "brand", href: "#/overview" }, h("span", { class: "seal", "aria-hidden": "true" }, "人"), h("span", null, "Hình Nhân ", h("small", null, "admin"))),
    ...[...groups].map(([g, ps]) => h("div", { class: "nav-group" }, h("h2", null, g), h("ul", null, ...ps.map((p) => navItem(p, pageId))))),
    h("div", { class: "side-foot" },
      themeSwitch(),
      h("div", { class: "who" },
        icon("user"),
        h("span", null, h("strong", null, me.username), h("small", null, me.role)),
      ),
      h("div", { class: "row gap-s" },
        h("button", { type: "button", class: "btn sm ghost", onclick: () => void changeOwnPassword() }, icon("key"), "Password"),
        h("button", {
          type: "button", class: "btn sm ghost",
          onclick: async () => {
            try {
              await api.logout();
            } catch {
              // signed out either way
            }
            shell = null;
            signIn("Signed out.");
          },
        }, icon("logout"), "Sign out"),
      ),
    ),
  );
  const menuBtn = h("button", { type: "button", class: "icon-btn menu-btn", "aria-label": "Menu", "aria-expanded": "false", "aria-controls": "side" }, icon("menu"));
  const scrim = h("div", { class: "scrim", hidden: true });
  const setDrawer = (open: boolean) => {
    document.body.classList.toggle("drawer-open", open);
    menuBtn.setAttribute("aria-expanded", String(open));
    scrim.hidden = !open;
  };
  menuBtn.addEventListener("click", () => setDrawer(!document.body.classList.contains("drawer-open")));
  scrim.addEventListener("click", () => setDrawer(false));
  nav.addEventListener("click", (e) => {
    if ((e.target as Element).closest("a")) setDrawer(false);
  });
  setDrawer(false);

  const actions = h("div", { class: "page-actions" });
  const body = h("div", { class: "page-body" });
  const title = page?.label ?? "Not found";
  document.title = `${title} · Hình Nhân admin`;
  const head = h("header", { class: "page-head" },
    menuBtn,
    h("h1", null, title),
    page?.ranged ? rangeBar(range, dash.maxRangeDays || 366) : null,
    actions,
  );
  const main = h("main", { id: "main", class: "main", tabindex: -1 }, head, body);
  clear(app);
  app.className = "shell";
  app.append(h("a", { class: "skip", href: "#main", onclick: (e: Event) => { e.preventDefault(); main.focus(); } }, "Skip to content"), nav, scrim, main);

  if (!page) {
    body.append(notice("warn", "There is no such page, or your role can't open it. ", h("a", { href: "#/overview" }, "Go to the overview.")));
    return;
  }
  const ctx: Ctx = {
    me, isAdmin, dash, sub, params, range, tz, chapters,
    chapterTitle: (id) => chapters.find((c) => c.id === id)?.title ?? id,
    root: body,
    actions,
    go: (path, p) => {
      location.hash = hashFor(path, p);
    },
    setParams: (p) => {
      const cur = parseHash();
      for (const [k, v] of Object.entries(p)) {
        if (v === null || v === "") cur.params.delete(k);
        else cur.params.set(k, v);
      }
      location.hash = hashFor([cur.page, ...cur.sub.map(encodeURIComponent)].join("/"), cur.params);
    },
    onCleanup: (f) => cleanups.push(f),
  };
  body.append(loading());
  Promise.resolve(page.render(ctx)).then(
    () => body.querySelector(":scope > .loading")?.remove(),
    (e: unknown) => {
      if (seq !== renderSeq) return;
      const a = e as ApiError;
      if (a.status === 401) return; // already back at sign-in
      clear(body);
      body.append(
        a.status === 503 && a.slug === "db_unavailable"
          ? notice("error", "The database is off. Reports and players need Postgres; start it and reload.")
          : notice("error", "This page could not load: ", a.message ?? String(e)),
      );
    },
  );
}

function themeSwitch(): HTMLElement {
  const cur = readTheme();
  const opts: [Theme, string, string][] = [["auto", "Auto", "contrast"], ["light", "Light", "sun"], ["dark", "Dark", "moon"]];
  const group = h("div", { class: "seg", role: "group", "aria-label": "Theme" });
  for (const [v, label, ic] of opts) {
    group.append(h("button", {
      type: "button", "aria-pressed": String(cur === v), title: label,
      onclick: (e: Event) => {
        applyTheme(v);
        group.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget)));
      },
    }, icon(ic), h("span", { class: "sr-only" }, label)));
  }
  return group;
}

function rangeBar(r: { from: string; to: string; tz: string }, maxDays: number): HTMLElement {
  const today = todayIn(r.tz, new Date());
  const presets = [1, 7, 30, 90, 365].filter((d) => d <= maxDays);
  const current = presets.find((d) => {
    const p = lastDays(d, today);
    return p.from === r.from && p.to === r.to;
  });
  const sel = h("select", { "aria-label": "Range" },
    ...presets.map((d) => h("option", { value: String(d), selected: d === current }, d === 1 ? "Today" : `Last ${d} days`)),
    h("option", { value: "custom", selected: current === undefined }, "Custom…"),
  );
  const from = h("input", { type: "date", value: r.from, max: today, "aria-label": "From" });
  const to = h("input", { type: "date", value: r.to, max: today, "aria-label": "To" });
  const custom = h("span", { class: "range-custom", hidden: current !== undefined }, from, h("span", { "aria-hidden": "true" }, "–"), to);
  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const tzSel = h("select", { "aria-label": "Time zone", title: "Days and hours are counted in this time zone" },
    ...[...new Set([browserTz, "UTC", r.tz])].map((z) => h("option", { value: z, selected: z === r.tz }, z)),
  );
  const err = h("span", { class: "form-error small", role: "alert" });
  const go = (p: Record<string, string>) => {
    const u = parseHash();
    for (const [k, v] of Object.entries(p)) u.params.set(k, v);
    u.params.delete("offset");
    location.hash = hashFor([u.page, ...u.sub.map(encodeURIComponent)].join("/"), u.params);
  };
  sel.addEventListener("change", () => {
    if (sel.value === "custom") {
      custom.hidden = false;
      from.focus();
      return;
    }
    go({ ...lastDays(Number(sel.value), todayIn(tzSel.value, new Date())), tz: tzSel.value });
  });
  const applyCustom = () => {
    const p = rangeProblem(from.value, to.value, maxDays);
    err.textContent = p ?? "";
    if (!p) go({ from: from.value, to: to.value, tz: tzSel.value });
  };
  from.addEventListener("change", applyCustom);
  to.addEventListener("change", applyCustom);
  tzSel.addEventListener("change", () => go({ from: r.from, to: r.to, tz: tzSel.value }));
  return h("div", { class: "range" }, icon("calendar"), sel, custom, tzSel, err);
}

// ---- boot ----

setSignedOutHandler(() => {
  shell = null;
  signIn("Your session ended. Sign in again.");
});

(async () => {
  app.append(loading());
  try {
    await start(await api.me());
  } catch (e) {
    const a = e as ApiError;
    signIn(a.status === 503 ? "The database is off, and the admin needs it." : a.status === 0 ? a.message : undefined);
  }
})();
