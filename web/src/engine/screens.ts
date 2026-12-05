// All front-of-house screens (menus/overlays). Each renders into the UI layer and
// drives the Game orchestrator. Copy is data-driven via i18n keys.
import type { Game } from "./game";
import type { Locale } from "./types";
import type { Settings } from "./state";
import { t, i18n } from "./i18n";
import { el, clear } from "./dom";
import { paperCard, zodiacTable } from "./calendar";

function overlay(g: Game, opts: { dim?: boolean } = {}): HTMLElement {
  return g.pushView(!!opts.dim);
}

function langToggle(g: Game): HTMLElement {
  const mk = (loc: Locale, label: string) =>
    el("button", {
      type: "button", class: "langbtn", "aria-pressed": i18n.current === loc,
      style: `height:44px;min-width:52px;border:none;background:${i18n.current === loc ? "rgba(214,178,104,.22)" : "transparent"};color:${i18n.current === loc ? "#fff3dc" : "var(--muted)"};font:600 max(calc(14px * var(--ui-scale)), var(--fs-min)) var(--sans);letter-spacing:.1em`,
      onclick: () => g.setLocale(loc),
    }, label);
  return el("div", { style: "display:flex;border:1px solid rgba(214,178,104,.45)" }, [mk("vi", "VI"), mk("en", "EN")]);
}

export function splash(g: Game): void {
  g.resetView();
  const o = overlay(g);
  o.style.background = "radial-gradient(ellipse at 50% 30%,#1a0f09,#070504)";
  o.append(el("div", { style: "position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:28px;padding:80px;text-align:center" }, [
    el("span", { class: "seal", style: "width:64px;height:64px;font-size:30px" }, "人"),
    el("h1", { class: "sr", style: "font-size:64px;margin:0;color:var(--cream)" }, t("game.title")),
    el("p", { class: "sr", style: "font-style:italic;font-size:calc(24px * var(--ui-scale));color:var(--muted-2);margin:0" }, t("game.tagline")),
    el("div", { class: "panel", style: "max-width:620px;padding:24px 30px;margin-top:10px" }, [
      el("span", { class: "lbl" }, t("splash.warnLabel")),
      el("p", { class: "bd", style: "margin-top:10px" }, t("splash.warnBody")),
    ]),
    el("button", { class: "btn", type: "button", onclick: () => g.showMainMenu() }, t("splash.enter")),
  ]));
}

export function mainMenu(g: Game): void {
  g.resetView();
  const o = overlay(g);
  const hasSave = g.hasAnySave();
  o.append(
    el("img", { src: g.menuBg(), alt: "", style: "position:absolute;inset:0;width:100%;height:100%;object-fit:cover" }),
    el("div", { style: "position:absolute;inset:0;background:linear-gradient(90deg,rgba(5,6,9,.94) 0%,rgba(5,6,9,.6) 36%,rgba(5,6,9,0) 60%)" }),
    el("div", { style: "position:absolute;inset:0;background:linear-gradient(0deg,rgba(5,6,9,.8),rgba(5,6,9,0) 26%)" }),
  );
  // The title on top and the menu at the bottom share one column, so on a short (phone)
  // stage the menu can never run off the bottom or under the title.
  const col = el("div", { class: "mm-col" });
  col.append(el("div", { class: "mm-title" }, [
    el("div", { style: "display:flex;align-items:center;gap:14px" }, [el("span", { style: "width:44px;height:1px;background:var(--gold)" }), el("span", { class: "lbl" }, t("menu.kicker"))]),
    el("div", { style: "display:flex;align-items:flex-start;gap:18px" }, [
      el("h1", { class: "sr mm-h1", style: "margin:0;font-weight:700;font-size:112px;line-height:.86;color:var(--cream);text-shadow:0 6px 40px rgba(0,0,0,.7)", html: t("game.title").replace(" ", "<br>") }),
      el("span", { class: "seal", style: "width:52px;height:52px;font-size:calc(26px * var(--ui-scale))" }, "人"),
    ]),
    el("p", { class: "sr", style: "margin:0;font-style:italic;font-size:calc(26px * var(--ui-scale));color:#d8ccb2" }, t("game.tagline")),
  ]));
  const nav = el("nav", { "aria-label": t("menu.nav"), style: "width:400px;display:flex;flex-direction:column;gap:2px" });
  const link = (label: string, sub: string | null, on: () => void, primary = false) =>
    // Real buttons: Space and Enter both work, and screen readers announce them as such.
    el("button", { type: "button", class: "menu-item", style: `display:flex;align-items:center;gap:16px;min-height:54px;width:100%;padding:0 22px;border:0;text-align:left;background:${primary ? "linear-gradient(90deg,rgba(158,34,22,.85),rgba(158,34,22,0))" : "transparent"};color:${primary ? "#fff3dc" : "#d8ccb2"};font:500 calc(18px * var(--ui-scale)) var(--sans);letter-spacing:.06em;${primary ? "border-left:2px solid var(--gold-bright)" : ""}`, onclick: () => on() },
      [el("span", { style: `width:8px;${primary ? "height:8px;transform:rotate(45deg);background:var(--gold-bright)" : ""}` }), label, sub ? el("span", { style: "font-size:max(calc(14px * var(--ui-scale)), var(--fs-min));color:#e9c9b4;letter-spacing:0" }, sub) : null]);
  if (hasSave) nav.append(link(t("menu.continue"), g.continueLabel(), () => g.continueGame(), true));
  nav.append(
    link(t("menu.new"), null, () => g.newGame()),
    link(t("menu.chapters"), null, () => g.showChapters()),
    link(t("menu.collection"), null, () => g.showCollection()),
    link(t("menu.settings"), null, () => g.showSettings()),
  );
  col.append(nav);
  o.append(col);
  o.append(el("div", { style: "position:absolute;right:44px;bottom:30px;display:flex;align-items:center;gap:20px" }, [
    el("span", { style: "font-size:max(calc(14px * var(--ui-scale)), var(--fs-min));color:#a99c82" }, t("menu.version", { v: g.version() })), langToggle(g),
  ]));
}

export function chapters(g: Game): void {
  g.resetView();
  const o = overlay(g, { dim: true });
  // Cards are .panel too: their gold corners sit 3px outside, inside the 4px padding.
  const grid = el("div", { class: "scroll-y", style: "display:grid;grid-template-columns:repeat(4,1fr);gap:16px;width:1080px;max-height:520px;padding:4px" });
  for (const ch of g.chapters()) {
    const unlocked = g.isChapterUnlocked(ch.id);
    const card = el("button", {
      class: "panel", type: "button",
      style: `padding:20px;display:flex;flex-direction:column;gap:10px;text-align:left;${unlocked ? "" : "opacity:.5;"}`,
      disabled: !unlocked,
      onclick: () => unlocked && g.startChapter(ch.id),
    }, [
      el("span", { class: "seal", style: "width:40px;height:40px;font-size:calc(18px * var(--ui-scale))" }, ch.numeral),
      el("h3", { class: "ttl", style: "font-size:calc(20px * var(--ui-scale))" }, t(ch.titleKey)),
      // A locked chapter keeps its subtitle to itself: those lines name what happens in it.
      unlocked && ch.subtitleKey ? el("p", { class: "bd mut", style: "font-size:max(calc(14px * var(--ui-scale)), var(--fs-min))" }, t(ch.subtitleKey)) : null,
      el("span", { class: "lbl", style: `color:${ch.playable ? "var(--gold)" : "var(--muted)"}` },
        unlocked ? (ch.playable ? t("chapters.play") : t("chapters.preview")) : t("chapters.locked")),
    ]);
    grid.append(card);
  }
  panelScreen(o, t("menu.chapters"), grid, () => g.showMainMenu());
}

export function settings(g: Game): void {
  const o = overlay(g, { dim: true });
  const s = g.settings.value;
  const rows = el("div", { class: "scroll-y", style: "display:flex;flex-direction:column;gap:18px;width:720px;max-height:520px;padding:4px 10px" });

  let rid = 0;
  // Each control is named by its row's label (screen readers read "Cỡ chữ, slider…").
  const row = (label: string, control: HTMLElement) => {
    const id = `set-${++rid}`;
    control.setAttribute("aria-labelledby", id);
    return el("div", { style: "display:flex;align-items:center;justify-content:space-between;gap:20px" }, [el("span", { class: "bd", id }, label), control]);
  };

  const commit = () => { g.settings.apply(); g.audioUpdate(); void g.settings.save(); };

  // language
  rows.append(row(t("settings.language"), langToggle(g)));
  // text scale
  // Sliders say a percentage, not "1.15".
  const pct = (r: HTMLInputElement) => r.setAttribute("aria-valuetext", `${Math.round(Number(r.value) * 100)}%`);
  const scale = el("input", { type: "range", class: "set-range", min: String(g.tuning.settingsScreen.textScaleMin), max: String(g.tuning.settingsScreen.textScaleMax), step: String(g.tuning.settingsScreen.textScaleStep), value: String(s.textScale) }) as HTMLInputElement;
  pct(scale);
  scale.addEventListener("input", () => { s.textScale = Number(scale.value); pct(scale); commit(); });
  rows.append(row(t("settings.textSize"), scale));
  // toggles
  const toggle = (val: boolean, on: (v: boolean) => void) => {
    const b = el("button", { type: "button", "aria-pressed": val, class: "btn2", style: "min-width:90px" }, val ? t("common.on") : t("common.off"));
    b.addEventListener("click", () => { const nv = b.getAttribute("aria-pressed") !== "true"; b.setAttribute("aria-pressed", String(nv)); b.textContent = nv ? t("common.on") : t("common.off"); on(nv); commit(); });
    return b;
  };
  rows.append(row(t("settings.reduceMotion"), toggle(s.reduceMotion, (v) => (s.reduceMotion = v))));
  rows.append(row(t("settings.reduceScare"), toggle(s.reduceScare, (v) => (s.reduceScare = v))));
  rows.append(row(t("settings.highContrast"), toggle(s.highContrast, (v) => (s.highContrast = v))));
  // colorblind
  const cb = el("select", { class: "set-select" }) as HTMLSelectElement;
  (["none", "protan", "deutan", "tritan"] as const).forEach((v) => cb.append(el("option", { value: v, selected: s.colorblind === v }, t(`settings.cb.${v}`))));
  cb.addEventListener("change", () => { s.colorblind = cb.value as Settings["colorblind"]; commit(); });
  rows.append(row(t("settings.colorblind"), cb));
  // volumes
  const vol = (label: string, get: () => number, set: (v: number) => void) => {
    const r = el("input", { type: "range", class: "set-range", min: "0", max: "1", step: "0.05", value: String(get()) }) as HTMLInputElement;
    pct(r);
    r.addEventListener("input", () => { set(Number(r.value)); pct(r); commit(); });
    return row(label, r);
  };
  rows.append(vol(t("settings.volMaster"), () => s.volMaster, (v) => (s.volMaster = v)));
  rows.append(vol(t("settings.volMusic"), () => s.volMusic, (v) => (s.volMusic = v)));
  rows.append(vol(t("settings.volSfx"), () => s.volSfx, (v) => (s.volSfx = v)));

  panelScreen(o, t("settings.title"), rows, () => g.back());
}

export function saveLoad(g: Game, mode: "save" | "load"): void {
  const o = overlay(g, { dim: true });
  const list = el("div", { class: "scroll-y", style: "display:flex;flex-direction:column;gap:12px;width:760px;max-height:520px;padding:4px" });
  void g.saves.list().then((slots) => {
    clear(list);
    slots.forEach((sl) => {
      const empty = !sl.savedAt;
      list.append(el("button", {
        class: "panel", type: "button", style: "padding:16px 20px;display:flex;align-items:center;justify-content:space-between;gap:16px;text-align:left",
        disabled: mode === "load" && empty,
        onclick: () => (mode === "save" ? g.saveToSlot(sl.slot) : g.loadSlot(sl.slot)),
      }, [
        el("div", { class: "center-col", style: "gap:4px" }, [
          el("span", { class: "ttl", style: "font-size:calc(19px * var(--ui-scale))" }, sl.slot === 0 ? t("save.autoslot") : t("save.slot", { n: sl.slot })),
          el("span", { class: "bd mut", style: "font-size:max(calc(14px * var(--ui-scale)), var(--fs-min))" }, empty ? t("save.empty") : `${sl.label || t("save.untitled")} · ${new Date(sl.savedAt).toLocaleString()}`),
        ]),
        el("span", { class: "lbl" }, empty ? "" : mode === "save" ? t("save.overwrite") : t("save.load")),
      ]));
    });
  });
  panelScreen(o, mode === "save" ? t("save.titleSave") : t("save.titleLoad"), list, () => g.back());
}

export function pause(g: Game): void {
  const o = overlay(g, { dim: true });
  const menu = el("div", { style: "display:flex;flex-direction:column;gap:10px;width:360px" }, [
    btnRow(t("pause.resume"), () => g.resume()),
    btnRow(t("pause.save"), () => g.showSaveLoad("save")),
    btnRow(t("pause.load"), () => g.showSaveLoad("load")),
    btnRow(t("pause.settings"), () => g.showSettings()),
    btnRow(t("pause.menu"), () => g.showMainMenu()),
  ]);
  panelScreen(o, t("pause.title"), menu, () => g.resume());
}

export function hint(g: Game): void {
  const puzzleId = g.currentPuzzleId;
  const levels = g.hintLevels(puzzleId);
  const o = overlay(g, { dim: true });
  const body = el("div", { style: "width:620px;display:flex;flex-direction:column;gap:14px" });
  const shown = g.hintShown(puzzleId);
  const render = () => {
    clear(body);
    if (!levels.length) { body.append(el("p", { class: "bd mut" }, t("hint.none"))); return; }
    for (let i = 0; i < levels.length; i++) {
      if (i < g.hintShown(puzzleId)) {
        body.append(el("div", { class: "panel", tabindex: "-1", style: "padding:14px 18px" }, [el("span", { class: "lbl" }, t("hint.level", { n: i + 1 })), el("p", { class: "bd", style: "margin-top:6px" }, t(levels[i]))]));
      }
    }
    if (g.hintShown(puzzleId) < levels.length) {
      body.append(el("button", {
        class: "btn", type: "button", disabled: g.state.incense <= 0 && !g.hintFree(puzzleId),
        // Focus lands on the hint just revealed, so it is read out and Tab continues.
        onclick: () => { if (g.burnIncense(puzzleId)) { render(); body.querySelector<HTMLElement>(".panel:last-of-type")?.focus({ preventScroll: true }); } },
      }, g.hintFree(puzzleId) ? t("hint.free") : g.state.incense > 0 ? t("hint.burn", { n: g.state.incense }) : t("hint.noIncense")));
    }
  };
  void shown;
  render();
  panelScreen(o, t("hint.title"), body, () => g.closeOverlay());
}

export function collection(g: Game): void {
  g.resetView();
  const o = overlay(g, { dim: true });
  const wrap = el("div", { style: "display:flex;flex-direction:column;gap:14px;width:1040px" });
  const grid = el("div", { class: "scroll-y", style: "display:grid;grid-template-columns:repeat(5,1fr);gap:14px;max-height:460px;padding:4px" });
  const keepsakes = g.config.collection.filter((c) => (c.kind ?? "keepsake") === "keepsake");
  const papers = g.config.collection.filter((c) => c.kind === "paper");
  for (const c of keepsakes) {
    const got = g.unlocks.collection.has(c.id);
    const icon = got && c.icon ? `/content/assets/${c.icon}` : "";
    grid.append(el("div", { class: "panel", style: `padding:16px;display:flex;flex-direction:column;gap:8px;${got ? "" : "opacity:.45"}` }, [
      el("div", { style: "height:96px;display:grid;place-items:center;font-size:40px;color:var(--gold)" },
        icon ? [el("img", { src: icon, alt: "", style: "max-width:100%;max-height:96px;object-fit:contain" })] : got ? "✦" : "？"),
      el("h3", { class: "ttl", style: "font-size:calc(17px * var(--ui-scale))" }, got ? t(c.nameKey) : t("collection.locked")),
      got && c.descKey ? el("p", { class: "bd mut", style: "font-size:max(calc(13px * var(--ui-scale)), var(--fs-min))" }, t(c.descKey)) : null,
    ]));
  }
  const found = papers.filter((c) => g.unlocks.collection.has(c.id)).length;
  wrap.append(grid, el("p", { class: "bd mut" }, t("collection.papers", { n: found, total: papers.length || 30 })));
  panelScreen(o, t("collection.title"), wrap, () => g.showMainMenu());
}

export function endings(g: Game): void {
  g.resetView();
  const o = overlay(g, { dim: true });
  const list = el("div", { style: "display:flex;flex-direction:column;gap:12px;width:720px" });
  for (const e of g.config.endings) {
    const got = g.unlocks.endings.has(e.id);
    list.append(el("div", { class: "panel", style: `padding:16px 20px;${got ? "" : "opacity:.45"}` }, [
      el("h3", { class: "ttl", style: "font-size:calc(18px * var(--ui-scale))" }, got ? t(e.nameKey) : t("endings.locked")),
      got && e.descKey ? el("p", { class: "bd mut" }, t(e.descKey)) : null,
    ]));
  }
  panelScreen(o, t("endings.title"), list, () => g.showMainMenu());
}

type JournalTab = "clues" | "family" | "canchi" | "keepsakes";
let journalTab: JournalTab = "clues";

export function journal(g: Game): void {
  const o = overlay(g, { dim: true });
  const wrap = el("div", { style: "width:760px;display:flex;flex-direction:column;gap:14px" });
  const tabs = el("div", { style: "display:flex;gap:8px", role: "tablist" });
  const body = el("div", { id: "journal-panel", class: "scroll-y", role: "tabpanel", style: "max-height:440px;display:flex;flex-direction:column;gap:10px;padding:4px 8px 4px 4px" });
  const family = g.journalFamily();
  const order: JournalTab[] = ["clues", "family", "canchi", "keepsakes"];
  // A tab pattern: one Tab stop for the row, arrows (and Home/End) move between tabs.
  const pick = (k: JournalTab) => { journalTab = k; render(); tabs.querySelector<HTMLElement>("[aria-selected='true']")?.focus({ preventScroll: true }); };
  const render = () => {
    clear(tabs); clear(body);
    order.forEach((k, i) => tabs.append(el("button", {
      type: "button", class: "btn2", role: "tab", "aria-selected": journalTab === k, "aria-controls": "journal-panel",
      id: `journal-tab-${k}`, tabindex: journalTab === k ? "0" : "-1",
      style: `height:40px;padding:0 16px;${journalTab === k ? "background:rgba(214,178,104,.22);color:#fff3dc" : ""}`,
      onclick: () => pick(k),
      onkeydown: (ev: Event) => {
        const e = ev as KeyboardEvent;
        const to = e.key === "ArrowRight" ? (i + 1) % order.length : e.key === "ArrowLeft" ? (i - 1 + order.length) % order.length
          : e.key === "Home" ? 0 : e.key === "End" ? order.length - 1 : -1;
        if (to >= 0) { e.preventDefault(); pick(order[to]); }
      },
    }, t(`journal.tab.${k}`))));
    body.setAttribute("aria-labelledby", `journal-tab-${journalTab}`);
    const empty = (key: string) => body.append(el("p", { class: "bd mut" }, t(key)));
    if (journalTab === "clues") {
      const notes = g.journalNotes();
      if (!notes.length) empty("journal.empty");
      notes.forEach((k) => {
        const cc = g.noteCloseup(k);
        const text = el("p", { class: "bd", style: "font-family:var(--hand);font-size:calc(19px * var(--ui-scale));white-space:pre-line;margin:0" }, t(k));
        if (!cc) { body.append(el("div", { class: "panel", style: "padding:12px 16px" }, [text])); return; }
        // A fact written from a close-up: its thumbnail opens that close-up again.
        const thumb = g.closeupThumb(cc);
        body.append(el("button", {
          type: "button", class: "panel jentry", "aria-label": t("journal.reopen", { what: t(k) }),
          onclick: () => { g.closeOverlay(); void g.reopenCloseup(cc).then(() => g.showJournal()); },
        }, [
          thumb ? el("img", { src: thumb, alt: "", style: "width:64px;height:64px;object-fit:cover;flex:none;border:1px solid rgba(214,178,104,.4)" }) : null,
          text,
          el("span", { "aria-hidden": "true", style: "margin-left:auto;color:var(--gold);font-size:max(calc(13px * var(--ui-scale)), var(--fs-min));letter-spacing:.1em" }, t("journal.view")),
        ]));
      });
    } else if (journalTab === "family") {
      if (!family) empty("journal.family.empty");
      else {
        body.append(el("h3", { class: "ttl", style: "font-size:calc(22px * var(--ui-scale))" }, t(family.titleKey)));
        family.bodyKeys.forEach((k) => body.append(el("p", { class: "bd", style: "font-family:var(--serif);font-size:calc(18px * var(--ui-scale));white-space:pre-line" }, t(k))));
      }
    } else if (journalTab === "canchi") {
      if (!g.hasAlmanac()) empty("journal.canchi.empty");
      else body.append(paperCard([el("b", { style: "font:700 calc(18px * var(--ui-scale)) var(--serif)" }, t("cal.zodiac.title")), zodiacTable()], 680));
    } else {
      const ks = g.keepsakesHeld();
      if (!ks.length) empty("journal.keepsakes.empty");
      ks.forEach((id) => {
        const def = g.config.items[id];
        body.append(el("div", { class: "panel", style: "padding:12px 16px;display:flex;gap:16px;align-items:center" }, [
          def?.icon ? el("img", { src: `/content/assets/${def.icon}`, alt: "", style: "width:72px;height:72px;object-fit:contain" }) : null,
          el("div", { class: "center-col", style: "gap:4px" }, [
            el("span", { class: "lbl" }, t("keepsake.label", { n: def?.keepsake ?? "" })),
            el("b", { class: "sr", style: "font-size:calc(20px * var(--ui-scale));color:var(--cream)" }, t(def?.nameKey)),
            el("p", { class: "bd mut", style: "font-size:max(calc(14px * var(--ui-scale)), var(--fs-min))" }, t(def?.descKey)),
          ]),
        ]));
      });
    }
  };
  render();
  wrap.append(tabs, body);
  panelScreen(o, t("hud.journal"), wrap, () => g.closeOverlay());
}

// ---- shared layout helpers ----
function btnRow(label: string, on: () => void): HTMLElement {
  return el("button", { class: "opt", type: "button", onclick: on, style: "justify-content:center" }, label);
}

let panelSeq = 0;
function panelScreen(o: HTMLElement, title: string, body: HTMLElement, onBack: () => void): void {
  const tid = `pnl-${++panelSeq}`;
  if (o.getAttribute("role") === "dialog") o.setAttribute("aria-labelledby", tid);
  const panel = el("div", { class: "panel", style: "padding:30px 36px;display:flex;flex-direction:column;gap:22px;max-width:94%;max-height:680px;box-sizing:border-box" }, [
    el("div", { style: "display:flex;align-items:center;justify-content:space-between;gap:20px" }, [
      el("h2", { class: "sr", id: tid, style: "margin:0;font-size:34px;color:var(--cream)" }, title),
      el("button", { class: "btn2", type: "button", onclick: onBack }, t("common.back")),
    ]),
    el("div", { class: "orn" }, [el("i"), el("b"), el("i")]),
    body,
  ]);
  o.style.display = "flex";
  o.style.alignItems = "center";
  o.style.justifyContent = "center";
  o.style.padding = "40px";
  o.append(panel);
}
