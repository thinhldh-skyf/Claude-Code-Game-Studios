// The close-up layer (cận cảnh): the scene blurs out and the clicked thing is drawn
// large in the middle, with what Minh notices, his line, and the buttons for what
// can be done with it (Nhặt, Lật, Đóng). Clues are always drawn — a date is printed
// on the stone, a name is written in the register — never only spoken.
import type { CloseupDef, CloseupFace, CloseupPaper, CloseupVisual, TextKey } from "./types";
import { t } from "./i18n";
import { el, onAbort } from "./dom";
import { monthGrid, paperCard, yearName, zodiacTable } from "./calendar";

// Same tier as visions/documents: above dialogue (30) and puzzles (40), below menus (50+).
const Z = 45;

export interface CloseupOpts {
  asset: (ref?: string) => string | undefined;
  bg?: string; // resolved URL of the backdrop
  /** Whether the primary button is offered (false when re-opened from the journal). */
  allowAction: boolean;
  /** Shown as "✎ Đã ghi vào sổ · …" when this opening wrote to the journal. */
  logged?: TextKey;
  reduceMotion: boolean;
  sound?: (id: string) => void;
}

/** How far a small face may be enlarged to fill the close-up (pictures are ~1.5× their
 *  card size in the art, so this stays sharp). */
const FIT_MAX = 1.5;

/** Resolves "action" when the primary button was pressed, else "close". */
export function showCloseup(host: HTMLElement, def: CloseupDef, opts: CloseupOpts): Promise<"action" | "close"> {
  return new Promise((resolve) => {
    let face = 0;
    const layer = el("div", {
      class: "closeup" + (opts.reduceMotion ? "" : " fade"),
      style: `position:absolute;inset:0;z-index:${Z};background:#0b0807;overflow:hidden`,
      role: "dialog", "aria-modal": "true", "aria-label": t(def.titleKey),
    });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); finish("close"); } };
    let done = false;
    const offAbort = onAbort(() => finish("close"));
    function finish(r: "action" | "close"): void {
      if (done) return;
      done = true;
      offAbort();
      window.removeEventListener("keydown", onKey);
      layer.remove();
      resolve(r);
    }
    // At once, not deferred: only Esc is handled, so the key that opened the close-up
    // can't close it, and an Esc pressed while it fades in must not be lost.
    window.addEventListener("keydown", onKey);

    if (opts.bg) {
      layer.append(el("div", { "aria-hidden": "true", style: `position:absolute;inset:-30px;background:url('${opts.bg}') center/cover;filter:blur(12px) brightness(.26)` }));
    }
    layer.append(el("div", { "aria-hidden": "true", style: "position:absolute;inset:0;background:radial-gradient(ellipse 50% 60% at 36% 52%,rgba(255,190,120,.08),rgba(0,0,0,.5) 80%)" }));

    const chip = (s: string) => el("span", { class: "cc-chip" }, s);
    layer.append(el("div", { style: "position:absolute;left:40px;top:30px;display:flex;flex-direction:column;gap:6px;max-width:780px" }, [
      el("div", { style: "display:flex;gap:10px;align-items:center" }, [
        chip(t("cc.label")), chip(t(def.kind === "take" ? "cc.kind.take" : "cc.kind.look")),
        def.placeKey ? el("span", { style: "font-size:max(calc(14px * var(--ui-scale)), var(--fs-min));color:var(--muted-2)" }, t(def.placeKey)) : null,
      ]),
      el("h1", { class: "sr", style: "margin:0;font-size:calc(40px * min(var(--ui-scale), 1.2));font-weight:700;line-height:1.05;color:var(--cream);text-shadow:0 2px 16px rgba(0,0,0,.8)" }, t(def.titleKey)),
    ]));
    layer.append(el("button", {
      class: "rb", type: "button", "aria-label": t("cc.close"), style: "position:absolute;right:40px;top:32px",
      onclick: () => finish("close"),
    }, [el("span", { html: "✕", style: "color:var(--gold-hi);font-size:calc(18px * var(--ui-scale))" })]));

    const stage = el("div", { class: "cc-stage", style: "position:absolute;left:70px;top:118px;width:750px;height:482px;display:flex;align-items:center;justify-content:center" });
    const side = el("div", { style: "position:absolute;right:40px;top:118px;bottom:34px;width:360px;display:flex;flex-direction:column;gap:14px;justify-content:flex-end" });
    layer.append(stage, side);
    if (opts.logged) {
      layer.append(el("div", { class: "cc-logged", role: "status" }, [el("span", { style: "color:var(--gold-hi)" }, t("cc.logged")), ` · ${t(opts.logged)}`]));
    }

    // A face smaller than its space (one photo, a short card) is enlarged to fill it, up
    // to FIT_MAX, so it never sits small in a field of black. Measured in layout px,
    // so the stage's own scale (a phone) doesn't enter into it.
    const fit = (): void => {
      const row = stage.firstElementChild as HTMLElement | null;
      if (!row?.isConnected) return;
      row.style.zoom = "";
      if (def.faces[face].visuals?.some((v) => v.keepSize)) return;
      const w = row.offsetWidth, h = row.offsetHeight;
      if (!w || !h) return;
      const z = Math.min(stage.clientWidth / w, stage.clientHeight / h, FIT_MAX);
      if (z > 1.04) row.style.zoom = z.toFixed(3);
    };
    const render = (afterFlip = false): void => {
      stage.replaceChildren(drawFace(def.faces[face], opts));
      fit();
      const f = def.faces[face];
      const kids: HTMLElement[] = [];
      if (f.notesKeys?.length) {
        // The notes give way first when the column runs out of height (large text on a
        // phone): they scroll inside their panel instead of riding up over the ✕.
        // The list scrolls, not the panel: the panel's gold corners sit 3px outside it
        // and would give a scrolling panel a sideways scrollbar.
        kids.push(el("div", { class: "panel cc-notes", style: "padding:16px 18px;display:flex;flex-direction:column;gap:8px;flex:0 1 auto;min-height:0" }, [
          el("span", { class: "lbl" }, t("cc.noticed")),
          el("div", { class: "cc-notes-list scroll-y", style: "display:flex;flex-direction:column;gap:8px;flex:0 1 auto;min-height:0" },
            f.notesKeys.map((k) => el("div", { style: "display:flex;gap:10px;font-size:max(calc(15px * var(--ui-scale)), var(--fs-min));line-height:1.45;color:var(--cream-2)" }, [
              el("span", { "aria-hidden": "true", style: "flex:none;width:6px;height:6px;margin-top:8px;transform:rotate(45deg);background:var(--gold)" }),
              el("span", {}, t(k)),
            ]))),
        ]));
      }
      if (f.sayKey) {
        kids.push(el("div", { class: "panel", style: "position:relative;padding:26px 22px 18px;margin-top:16px;flex:none" }, [
          el("span", { class: "np" }, t(f.speaker ?? "sp.minh")),
          el("p", { class: "say", style: "font-size:calc(21px * var(--ui-scale))" }, t(f.sayKey)),
        ]));
      }
      const btns = el("div", { style: "display:flex;gap:10px;flex-wrap:wrap;flex:none" });
      let primary: HTMLElement | null = null;
      if (def.action && opts.allowAction) {
        primary = el("button", { class: "btn", type: "button", style: "flex:1 1 100%", onclick: () => { opts.sound?.(def.action?.sound ?? "pickup"); finish("action"); } }, t(def.action.labelKey));
        btns.append(primary);
      }
      let flip: HTMLElement | null = null;
      if (def.faces.length > 1) {
        flip = el("button", { class: "btn2 cc-b2", type: "button", onclick: () => {
          face = (face + 1) % def.faces.length; opts.sound?.("page"); render(true);
        } }, t(f.flipKey ?? "cc.flip"));
        btns.append(flip);
      }
      // Lật and Đóng share a line while both labels fit on one line each; when they don't
      // (a long "Lật về tháng 8", large text) each takes a line of its own, never two.
      const close = el("button", { class: "btn2 cc-b2", type: "button", onclick: () => finish("close") }, t("cc.close"));
      btns.append(close);
      kids.push(btns);
      side.replaceChildren(...kids);
      // After a flip the keyboard stays on Lật (a second Enter turns back, it never takes
      // or closes). A look close-up's action can't be undone (lighting incense), so it
      // starts on Đóng; picking something up starts on the pick-up button.
      const first = afterFlip ? flip : def.kind === "take" ? primary : null;
      focusTarget = first ?? close;
      focusTarget.focus({ preventScroll: true });
    };
    let focusTarget: HTMLElement | null = null;
    render();
    host.append(layer);
    fit();
    // The first render runs before the layer is in the page, where focus() does nothing.
    (focusTarget as HTMLElement | null)?.focus({ preventScroll: true });
  });
}

function drawFace(f: CloseupFace, opts: CloseupOpts): HTMLElement {
  // Wraps rather than spilling under the notes column when a face has a picture and a card.
  const row = el("div", { style: "display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:22px 30px;max-width:100%;max-height:100%" });
  for (const v of f.visuals ?? []) row.append(drawVisual(v, opts));
  if (f.paper) row.append(drawPaper(f.paper));
  if (f.calendar) {
    const c = f.calendar;
    row.append(paperCard([
      el("div", { style: "display:flex;justify-content:space-between;align-items:baseline;gap:12px" }, [
        el("b", { style: "font:700 calc(22px * var(--ui-scale)) var(--serif);white-space:nowrap" }, t("cal.monthTitle", { m: c.month, y: c.year })),
        el("span", { style: "font:400 max(calc(13px * var(--ui-scale)), var(--fs-min)) var(--sans);color:#5a4630;text-align:right" }, c.subtitleKey ? t(c.subtitleKey) : yearName(c.year)),
      ]),
      monthGrid(c.year, c.month, { crossUntil: c.crossUntil, circle: c.circle, compact: true }),
      c.noteKey ? el("p", { style: "margin:0;font:400 calc(22px * var(--ui-scale)) var(--hand);color:#8f2318;transform:rotate(-2deg)" }, t(c.noteKey)) : null,
    ], 420));
  }
  if (f.angle !== undefined) row.append(angleSketch(f.angle));
  if (f.zodiac) {
    row.append(paperCard([
      el("b", { style: "font:700 calc(18px * var(--ui-scale)) var(--serif);letter-spacing:.06em" }, t("cal.zodiac.title")),
      zodiacTable(),
    ], 640));
  }
  return row;
}

function drawVisual(v: CloseupVisual, opts: CloseupOpts): HTMLElement {
  const w = v.w ?? 300, h = v.h ?? 375;
  const card = el("div", {
    style: `position:relative;width:${w}px;height:${h}px;flex:none;overflow:hidden;box-shadow:0 34px 70px rgba(0,0,0,.75),0 0 0 1px rgba(214,178,104,.35);${v.dim ? "filter:sepia(.55) brightness(.85)" : ""}`,
  }, [
    // Clue pictures are described for screen readers, including a changed state.
    el("img", { src: opts.asset(v.img) ?? "", alt: [v.altKey ? t(v.altKey) : "", v.ghost ? t(`cc.ghost.${v.ghost}`) : ""].filter(Boolean).join(". "),
      style: v.fit === "contain"
        ? "width:100%;height:100%;object-fit:contain;padding:8%;box-sizing:border-box;filter:drop-shadow(0 18px 22px rgba(0,0,0,.85))"
        : `width:100%;height:100%;object-fit:cover;object-position:${v.pos ?? "50% 50%"}` }),
  ]);
  if (v.fit === "contain") card.classList.add("cc-mat");
  if (v.ghost === "eyes") {
    // Two painted eyes with a red glint, on the effigy's blank face.
    card.append(el("span", { "aria-hidden": "true", class: "cc-eyes" }));
  } else if (v.ghost === "girl") {
    // A pale face and long wet hair just behind the sitter's shoulder.
    card.append(el("span", { "aria-hidden": "true", class: "cc-girl" }, [el("i"), el("b")]));
  } else if (v.ghost === "facing") {
    card.append(el("span", { "aria-hidden": "true", style: "position:absolute;inset:0;background:radial-gradient(circle at 46% 30%,rgba(0,0,0,0) 12%,rgba(0,0,0,.55) 40%)" }));
  }
  if (v.icon) {
    card.append(el("img", { src: opts.asset(v.icon) ?? "", alt: "", style: "position:absolute;right:14px;bottom:14px;width:96px;height:96px;object-fit:contain;filter:drop-shadow(0 8px 14px rgba(0,0,0,.8))" }));
  }
  if (!v.captionKey) return card;
  return el("div", { style: "display:flex;flex-direction:column;gap:10px;align-items:center" }, [
    card, el("span", { class: "cc-cap" + (v.hand ? " hand" : ""), style: `max-width:${w}px` }, t(v.captionKey)),
  ]);
}

function drawPaper(p: CloseupPaper): HTMLElement {
  const scraped = new Set(p.scraped ?? []);
  const heads = new Set(p.heads ?? []);
  const stone = p.style === "stone";
  const letter = p.style === "letter";
  // Two columns only while they fit: with large text (or a phone's text floor) the
  // second column overflowed into a third one, cut off at the edge. One column scrolls.
  const stageEl = document.getElementById("stage");
  const tight = !!stageEl?.classList.contains("small") ||
    parseFloat(getComputedStyle(stageEl ?? document.documentElement).getPropertyValue("--ui-scale-user") || "1") > 1.15;
  const cols = p.columns && p.columns > 1 && !tight ? p.columns : 1;
  const box = el("article", {
    class: "cc-paper" + (stone ? " stone" : (letter ? " letter" : "") + " scroll-y on-paper"),
    // A headstone is drawn in CSS (.cc-paper.stone): weathered grain, moss, a carved
    // border and a plinth; its lines are cut into it.
    style: stone
      ? ""
      : `width:${letter ? 470 : 500}px;max-height:470px;box-sizing:border-box;padding:28px 32px;` +
        (letter
          ? "background:repeating-linear-gradient(180deg,rgba(0,0,0,0) 0 34px,rgba(60,90,140,.2) 34px 35px),linear-gradient(180deg,#f2ead7,#e3d6ba);background-position:0 30px,0 0;font-family:var(--hand);color:#2b211a;transform:rotate(-.6deg)"
          : "background:linear-gradient(180deg,#efe3c6,#ddcba4);font-family:var(--serif);color:#2a1d10") +
        ";box-shadow:0 34px 70px rgba(0,0,0,.75);display:flex;flex-direction:column;gap:6px" +
        (cols > 1 ? `;width:640px;display:block;column-count:${cols};column-gap:28px` : p.columns && p.columns > 1 ? ";width:560px" : ""),
  });
  if (stone) box.append(el("span", { class: "cc-stone-moss", "aria-hidden": "true" }), el("span", { class: "cc-stone-orn", "aria-hidden": "true" }));
  if (p.titleKey) box.append(el("b", { style: stone ? "font:600 max(calc(15px * var(--ui-scale)), var(--fs-min)) var(--serif);letter-spacing:.4em" : "font:700 max(calc(15px * var(--ui-scale)), var(--fs-min)) var(--sans);letter-spacing:.14em;color:#6a150d;margin-bottom:6px" }, t(p.titleKey)));
  p.lineKeys.forEach((k, i) => {
    const text = t(k);
    if (scraped.has(i)) {
      // Only the shape of a line survives the knife: the words are not in the page at all.
      box.append(el("p", { class: "cc-scraped", "aria-label": t("cc.scraped") }, [el("span", { "aria-hidden": "true" }, text.replace(/\S/g, "▆"))]));
      return;
    }
    box.append(el("p", {
      style: stone
        ? `margin:0;font:${i === 0 ? "700 calc(26px * var(--ui-scale))" : "500 calc(17px * var(--ui-scale))"} var(--serif)`
        : heads.has(i)
          ? "margin:8px 0 0;font:700 max(calc(14px * var(--ui-scale)), var(--fs-min)) var(--sans);letter-spacing:.12em;color:#6a150d;text-transform:uppercase"
          : `margin:0;font-size:calc(${letter ? 21 : 18}px * var(--ui-scale));line-height:1.45;white-space:pre-line`,
    }, text));
  });
  if (p.signatureKey) box.append(el("p", { style: "margin:10px 0 0;text-align:right;font-size:calc(21px * var(--ui-scale))" }, t(p.signatureKey)));
  return box;
}

/** Minh's sketch of the knife cut on the window sill: the sill edge, the cut, and
 *  the arc between them, in pencil on journal paper. */
function angleSketch(deg: number): HTMLElement {
  return paperCard([
    el("span", { html: angleSketchSvg(deg, 330, 204) }),
    el("p", { style: "margin:0;font:400 calc(20px * var(--ui-scale)) var(--hand);color:#2a1d10" }, t("cc.angle.caption", { deg })),
  ], 380);
}

/** The pencil sketch itself (sill edge, the cut, the arc), shared with the well puzzle. */
export function angleSketchSvg(deg: number, w: number, h: number): string {
  const r = (deg * Math.PI) / 180;
  const ox = 250, oy = 220, L = 190;
  const x = ox + L * Math.cos(r), y = oy - L * Math.sin(r); // measured from the edge, to the right
  const ax = ox + 54 * Math.cos(r), ay = oy - 54 * Math.sin(r);
  return `<svg viewBox="0 0 420 260" width="${w}" height="${h}" role="img" aria-label="${t("cc.angle.aria")}">` +
    `<line x1="40" y1="${oy}" x2="400" y2="${oy}" stroke="#3a2a18" stroke-width="5"/>` +
    `<line x1="${ox}" y1="${oy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#6a150d" stroke-width="4" stroke-linecap="round"/>` +
    `<path d="M ${ox + 54} ${oy} A 54 54 0 ${deg > 180 ? 1 : 0} 0 ${ax.toFixed(1)} ${ay.toFixed(1)}" fill="none" stroke="#3a2a18" stroke-width="2" stroke-dasharray="4 4"/>` +
    `</svg>`;
}
