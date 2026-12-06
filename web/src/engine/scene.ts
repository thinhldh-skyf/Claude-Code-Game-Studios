// Renders a scene into the UI layer: background, chapter header, HUD, hotspots and
// the inventory bar. Also renders letter / intertitle / flashback scene types.
import type { Hotspot, ItemDef, Scene } from "./types";
import type { GameState } from "./state";
import { t } from "./i18n";
import { el, clear } from "./dom";
import { evalCond, sceneBg, sceneLayers } from "./script";

export interface SceneDeps {
  state: GameState;
  asset: (ref?: string) => string | undefined;
  itemDef: (id: string) => ItemDef | undefined;
  onHotspot: (hs: Hotspot) => void;
  goto: (scene: string) => void;
  openHint: () => void;
  openJournal: () => void;
  openPause: () => void;
  reduceMotion: () => boolean;
  incenseCap: () => number; // how many incense pips the HUD shows
  onItem: (id: string) => void; // click a slot: pick up / put down
  onInspect: (id: string) => void; // "Xem" on the held item
  onDrop: () => void;
}

/** The hotspot whose label a first tap opened (touch screens). */
let peeked: string | null = null;
// Decided by the input that made the click, not by the device: a laptop with a touch
// screen or an iPad with a mouse uses both. Keyboard activation is never a touch.
let touchInput = false;
window.addEventListener("pointerdown", (e) => { touchInput = e.pointerType === "touch"; }, true);
window.addEventListener("keydown", () => { touchInput = false; }, true);
const isTouch = (): boolean => touchInput;

export function renderScene(host: HTMLElement, scene: Scene, deps: SceneDeps): void {
  clear(host);
  const stage = el("div", { style: "position:absolute;inset:0", class: deps.reduceMotion() ? "" : "fade" });

  // background, then its layers: each layer is the background's size and is laid out
  // the same way (cover, centred, same filter), so it lands on the same pixels.
  const bgUrl = deps.asset(sceneBg(scene, deps.state));
  const filter = scene.bgFilter ? `filter:${scene.bgFilter};` : scene.bgBlur ? `filter:blur(${scene.bgBlur}px) brightness(.4);` : "";
  const bg = el("div", {
    style:
      "position:absolute;inset:0;background:#0b0807;background-size:cover;background-position:center;" +
      (bgUrl ? `background-image:url('${bgUrl}');` : "background:radial-gradient(ellipse at 50% 40%,#1a1008,#0b0807);") +
      filter,
  });
  stage.append(bg);
  for (const layer of sceneLayers(scene, deps.state)) {
    const url = deps.asset(layer);
    if (url) stage.append(el("div", { class: "bg-layer", "data-layer": layer, "aria-hidden": "true",
      style: `position:absolute;inset:0;background:url('${url}') center/cover no-repeat;${filter}` }));
  }
  // vignette + top/bottom scrims to seat UI
  stage.append(el("div", { style: "position:absolute;left:0;right:0;top:0;height:200px;background:linear-gradient(rgba(6,4,3,.85),rgba(6,4,3,0))" }));
  stage.append(el("div", { class: "bottom-scrim", style: `position:absolute;left:0;right:0;bottom:0;height:${scene.bottomScrim ?? 330}px;background:linear-gradient(rgba(6,4,3,0),rgba(6,4,3,.94) 62%)` }));

  if (scene.type === "letter" || scene.type === "intertitle" || scene.type === "flashback") {
    stage.append(renderProse(scene, deps));
    host.append(stage);
    return;
  }

  // chapter header
  stage.append(renderHeader(scene, deps));
  // HUD
  stage.append(renderHud(deps));

  // hotspots — labels open to the left near the right edge so they stay on stage
  const held = deps.state.held;
  for (const hs of scene.hotspots ?? []) {
    if (!evalCond(hs.requires, deps.state)) continue;
    if (hs.once && deps.state.seen.has(`hs:${scene.id}:${hs.id}`)) continue;
    const flip = hs.x > 900;
    // Looked at → the ring dims; changed since → it lights and pulses once more.
    const changed = !!hs.changedWhen && evalCond(hs.changedWhen, deps.state) && !deps.state.seen.has(`chg:${scene.id}:${hs.id}`);
    // A TAKE spot stays bright until its thing is taken (then it disappears).
    const looked = !changed && !hs.nav && hs.kind !== "take" && deps.state.seen.has(`v:${scene.id}:${hs.id}`);
    const kind = hs.nav ? "go" : hs.kind;
    const hintKey = hs.hintAlt?.find((h) => evalCond(h.when, deps.state))?.key ?? hs.hintKey;
    const cls = ["hs", flip ? "flip" : "", hs.nav ? "nav" : "", hs.subtle ? "subtle" : "", held && !hs.nav ? "using" : "",
      looked ? "looked" : "", changed ? "changed" : ""].filter(Boolean).join(" ");
    const pos = flip ? `right:${1280 - hs.x - 46}px;top:${hs.y}px` : `left:${hs.x}px;top:${hs.y}px`;
    const spot = el("button", {
      class: cls, style: pos, type: "button", "data-hs": hs.id,
      // Holding an item, a spot is a place to use it: say so first.
      "aria-label": [held && !hs.nav ? t("hs.useHeld", { item: t(deps.itemDef(held)?.nameKey ?? held) }) : t(kind ? `hs.kind.${kind}` : ""),
        t(hs.labelKey), hintKey ? t(hintKey) : ""].filter(Boolean).join(". "),
      onclick: () => {
        // Touch has no hover: the first tap shows what the spot is (XEM, NHẶT…), the
        // second tap does it. A held item is used straight away.
        const key = `${scene.id}:${hs.id}`;
        // Subtle spots show no label, so a peek would look like a dead tap: act at once.
        if (isTouch() && !hs.subtle && !deps.state.held && peeked !== key) {
          peeked = key;
          stage.querySelectorAll(".hs.peek").forEach((x) => x.classList.remove("peek"));
          spot.classList.add("peek");
          return;
        }
        peeked = null;
        deps.onHotspot(hs);
      },
    }, [
      // An exit points the way it leads: back exits sit on the left edge.
      el("span", { class: "r" }, [hs.nav ? el("span", { class: "arr" + (hs.x < 320 ? " left" : ""), "aria-hidden": "true" }, "➜") : el("i")]),
      el("div", { class: "p" }, [
        kind && !hs.subtle ? el("em", { class: `tag ${kind}` }, t(`hs.kind.${kind}`)) : null,
        el("b", {}, t(hs.labelKey)),
        hintKey ? el("span", {}, t(hintKey)) : null,
      ]),
    ]);
    stage.append(spot);
  }

  // right-click anywhere puts the held item down
  stage.addEventListener("contextmenu", (e) => { if (deps.state.held) { e.preventDefault(); deps.onDrop(); } });
  // A tap on empty scene hides the label a first tap opened.
  stage.addEventListener("click", (e) => {
    if (!(e.target as HTMLElement).closest(".hs")) { peeked = null; stage.querySelectorAll(".hs.peek").forEach((x) => x.classList.remove("peek")); }
  });

  // inventory bar
  stage.append(renderInventory(deps));
  host.append(stage);
}

function renderHeader(scene: Scene, deps: SceneDeps): HTMLElement {
  const clockKey = scene.clockAlt?.find((c) => evalCond(c.when, deps.state))?.key ?? scene.clockKey;
  return el("div", { class: "chhdr" }, [
    scene.chapterNumeral ? el("span", { class: "seal" }, scene.chapterNumeral) : null,
    el("div", { class: "center-col", style: "gap:3px" }, [
      scene.chapterLabelKey ? el("span", { class: "lbl" }, t(scene.chapterLabelKey)) : null,
      // A heading that takes focus on scene entry, so a keyboard or screen-reader
      // player lands on where they are instead of on the page body.
      scene.titleKey ? el("span", { class: "sr st", role: "heading", "aria-level": "1", tabindex: "-1" }, t(scene.titleKey)) : null,
      clockKey ? el("span", { class: "clock" }, [el("span", { class: "dot" }), t(clockKey)]) : null,
    ]),
  ]);
}

function renderHud(deps: SceneDeps): HTMLElement {
  const incenseBtn = el("button", { class: "hintpill", type: "button", onclick: deps.openHint });
  paintIncense(incenseBtn, deps.state.incense ?? 0, deps.incenseCap());
  const journalBtn = el("button", { class: "rb", type: "button", "aria-label": t("hud.journal"), onclick: deps.openJournal },
    [el("span", { html: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 20 20" fill="none" stroke="#efe4cc" stroke-width="1.4" stroke-linejoin="round"><path d="M4 2 H15 V18 H4 Z"/><path d="M7 2 V18 M10 7 H13 M10 10 H13"/></svg>' })]);
  const pauseBtn = el("button", { class: "rb", type: "button", "aria-label": t("hud.pause"), onclick: deps.openPause },
    [el("span", { html: '<svg aria-hidden="true" width="20" height="14" viewBox="0 0 18 12" stroke="#efe4cc" stroke-width="1.4" stroke-linecap="round"><path d="M1 1 H17 M1 6 H17 M1 11 H11"/></svg>' })]);
  return el("div", { class: "hud" }, [incenseBtn, journalBtn, pauseBtn]);
}

/** The "Hỏi bà" pill: a bowl with up to three lit sticks, and one diamond per stick
 *  the player may hold (lit = still to burn). Repainted in place when the count changes. */
export function paintIncense(btn: HTMLElement, n: number, cap: number): void {
  btn.setAttribute("aria-label", t("hud.hintCount", { n }));
  const stick = (x: number, lit: boolean) => lit
    ? `<path d="M${x} 33 L${x} 26" stroke="#d9b56a" stroke-width="2" stroke-linecap="round"/><path d="M${x} 26 L${x} 10" stroke="#b3291c" stroke-width="2.2" stroke-linecap="round"/><circle cx="${x}" cy="8.6" r="3.4" fill="url(#hn-emb)"/><circle cx="${x}" cy="8.8" r="1.2" fill="#ffe2a8"/><path d="M${x} 6 C${x - 3} 3 ${x + 3} 0.5 ${x} -3" stroke="rgba(235,225,210,0.38)" stroke-width="1" fill="none" stroke-linecap="round"/>`
    : `<path d="M${x} 33 L${x} 25" stroke="#6b5a46" stroke-width="2.2" stroke-linecap="round"/><circle cx="${x}" cy="24.6" r="1.3" fill="#3a3330"/>`;
  const svg = `<svg aria-hidden="true" width="44" height="44" viewBox="0 -4 48 48" style="overflow:visible"><defs>` +
    `<radialGradient id="hn-emb"><stop offset="0" stop-color="#ffd08a"/><stop offset=".45" stop-color="#ff7a2e"/><stop offset="1" stop-color="#ff4a10" stop-opacity="0"/></radialGradient>` +
    `<linearGradient id="hn-bowl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f0d28e"/><stop offset=".45" stop-color="#b08a48"/><stop offset="1" stop-color="#4a3218"/></linearGradient></defs>` +
    // Three sticks in the bowl share the cap: with a cap of 6 each burning stick is two
    // asks, and the diamonds beside it count the asks left one by one.
    stick(15, n > 0) + stick(24, n > cap / 3) + stick(33, n > (2 * cap) / 3) +
    `<path d="M8 33 Q8 43 24 43 Q40 43 40 33 Z" fill="url(#hn-bowl)"/><ellipse cx="24" cy="33" rx="16" ry="3.6" fill="#2a1a0e" stroke="#e6c47c" stroke-width="1"/>` +
    `<ellipse cx="24" cy="33.4" rx="13" ry="2.4" fill="#8f8a80" opacity=".55"/><path d="M18 43 L16 45 M30 43 L32 45" stroke="#7a5a2a" stroke-width="1.6" stroke-linecap="round"/></svg>`;
  const pips = Array.from({ length: Math.max(cap, n) }, (_, i) => `<i class="${i < n ? "on" : ""}"></i>`).join("");
  btn.innerHTML = `${svg}<span class="hp-txt"><span class="hp-lbl">${t("hud.askGrandma")}</span><span class="hp-pips">${pips}</span></span>`;
}

/** A pointer that can hover (a mouse), not a touch screen. */
const canHover = (): boolean => typeof matchMedia !== "function" || matchMedia("(hover: hover)").matches;
/** Focus that came from the keyboard (or would show a focus ring), not from a tap. */
function keyboardFocus(node: HTMLElement): boolean {
  try { return node.matches(":focus-visible"); } catch { return true; }
}

function renderInventory(deps: SceneDeps): HTMLElement {
  const entries = [...deps.state.inventory.entries()];
  // Smaller slots once the bag fills up, so the bar stays inside the stage.
  const bar = el("div", { class: "panel invbar" + (entries.length > 8 ? " dense" : ""), role: "group", "aria-label": t("hud.inventory") });
  const held = deps.state.held;
  const heldDef = held ? deps.itemDef(held) : undefined;
  const idle = held ? t("hud.holding", { item: t(heldDef?.nameKey) }) : entries.length ? t("hud.inventory.tip") : t("hud.inventory.empty");
  // The bar is centred, so anything inside that changes width on hover slides the
  // slots out from under the cursor. The name sits in a fixed-width cell; the
  // longer description floats above the bar where it can't move anything.
  const descEl = el("span", { class: "invdesc", "aria-live": "polite" }, idle);
  const tip = el("div", { class: "panel invtip", "aria-hidden": "true" });
  const show = (label: string, desc: string) => {
    descEl.textContent = label;
    tip.textContent = desc;
    tip.classList.toggle("on", !!desc);
  };
  const hide = () => { descEl.textContent = idle; tip.classList.remove("on"); };
  entries.forEach(([id, count]) => {
    const def = deps.itemDef(id);
    const icon = deps.asset(def?.icon);
    const label = count > 1 ? `${t(def?.nameKey)} ×${count}` : t(def?.nameKey);
    const slot = el("button", {
      class: "slot" + (held === id ? " on" : ""), type: "button", "data-item": id, // data-item: tests find a slot by item id
      "aria-label": `${label}. ${t(def?.descKey)}`,
      "aria-pressed": held === id,
      style: "position:relative",
      onclick: () => deps.onItem(id),
      // The floating description is for a mouse hovering or a keyboard moving along the
      // bar. A finger tapping a slot (which also focuses it) must not leave it floating
      // over the scene's hotspots.
      onmouseenter: () => { if (canHover()) show(label, t(def?.descKey)); },
      onmouseleave: hide,
      onfocus: (e: Event) => { if (keyboardFocus(e.currentTarget as HTMLElement)) show(label, t(def?.descKey)); },
      onblur: hide,
    }, [
      icon ? el("img", { src: icon, alt: "" }) : el("span", { class: "sr", style: "font-size:calc(26px * var(--ui-scale));color:var(--gold)" }, t(def?.nameKey).slice(0, 1)),
      count > 1 ? el("span", { class: "bdg", "aria-hidden": "true" }, `×${count}` ) : null,
    ]);
    bar.append(slot);
  });
  if (entries.length) bar.append(el("span", { style: "width:1px;height:40px;margin:0 6px;background:rgba(214,178,104,.3)" }));
  bar.append(descEl, tip);
  if (held) {
    bar.append(
      el("button", { class: "btn2", type: "button", style: "height:44px;padding:0 16px", onclick: () => deps.onInspect(held) }, t("hud.inspect")),
      el("button", { class: "btn2", type: "button", style: "height:44px;padding:0 14px", "aria-label": t("hud.drop"), onclick: () => deps.onDrop() }, "✕"),
    );
  }
  return bar;
}

function renderProse(scene: Scene, deps: SceneDeps): HTMLElement {
  const wrap = el("div", { style: "position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:80px" });
  const paras = scene.bodyKeys ?? (scene.bodyKey ? [scene.bodyKey] : []);
  const accent = new Set(scene.accentKeys ?? []);
  const panel = el("div", {
    class: scene.type === "letter" ? "" : "",
    style:
      scene.type === "letter"
        ? "max-width:720px;padding:56px 60px;background:linear-gradient(180deg,#efe3c6,#e2d2ad);color:#2a1d10;box-shadow:0 30px 80px rgba(0,0,0,.6);font-family:var(--hand);transform:rotate(-.6deg)"
        : "max-width:860px;text-align:center;color:var(--cream)",
  }, [
    scene.titleKey ? el("h1", { class: "sr", style: scene.type === "letter" ? "margin:0 0 20px;font-size:34px" : "font-size:48px;margin:0 0 24px;color:var(--cream)" }, t(scene.titleKey)) : null,
    ...paras.map((p) => el("p", { style: scene.type === "letter" ? `font-size:calc(23px * var(--ui-scale));line-height:1.7;margin:0 0 16px;${accent.has(p) ? "color:#8f2318" : ""}` : "font-size:calc(24px * var(--ui-scale));line-height:1.7;margin:0 0 18px;font-family:var(--serif)" }, t(p))),
    scene.signatureKey ? el("p", { style: "text-align:right;font-size:calc(22px * var(--ui-scale));margin-top:24px" }, t(scene.signatureKey)) : null,
    el("div", { style: "text-align:center;margin-top:30px" }, [
      el("button", { class: "btn", type: "button", onclick: () => scene.continueScene && deps.goto(scene.continueScene) }, t("common.continue")),
    ]),
  ]);
  wrap.append(panel);
  return wrap;
}
