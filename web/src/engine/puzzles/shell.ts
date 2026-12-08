// Shared by every puzzle kind: the modal shell, focus and status helpers, the
// solved / wrong reactions, and the tile face used by the order puzzles.
import type { AnyPuzzle, Tuning } from "../types";
import { t } from "../i18n";
import { el, onAbort } from "../dom";
import { paintIncense } from "../scene";

export interface PuzzleDeps {
  onHint?: (puzzleId: string) => void;
  sound?: (id: string) => void;
  asset?: (ref?: string) => string | undefined;
  onWrong?: () => void;
  /** Open the almanac on top of this puzzle (the lock needs a lookup). */
  openAlmanac?: () => void;
  /** Once per game, on the first wrong answer: a line saying where hints are. */
  wrongNote?: () => string | undefined;
  /** Incense left and the cap, for the puzzle's own "Hỏi bà" pill. */
  incense?: () => [number, number];
  /** Master × effects volume, 0..1, for sounds a puzzle makes itself. */
  volume?: () => number;
  /** Settings → softer scares: puzzles skip their own stings. */
  reduceScare?: boolean;
  /** The tunable settings: pause before a solved puzzle closes, wheels pacing. */
  tuning: Tuning;
}

/** The puzzle's "Hỏi bà" button: the same incense pill as the HUD (not a ☰, which
 *  reads as a menu), so the cost is in sight. Repainted with the HUD's. */
export function hintPill(def: { id: string }, deps: PuzzleDeps): HTMLButtonElement | null {
  if (!deps.onHint) return null;
  const b = el("button", { class: "hintpill pz-hint", type: "button", onclick: () => deps.onHint!(def.id) }) as HTMLButtonElement;
  const [n, cap] = deps.incense?.() ?? [0, 0];
  paintIncense(b, n, cap);
  return b;
}

// ---- shared modal shell ----
export interface Shell {
  scrim: HTMLElement;
  panel: HTMLElement;
  body: HTMLElement;
  footer: HTMLElement;
  feedback: HTMLElement;
  close: (ok: boolean) => void;
  markSolved: () => void;
}

export function shell(host: HTMLElement, def: AnyPuzzle, deps: PuzzleDeps, resolve: (v: boolean) => void): Shell {
  const scrim = el("div", { class: "scrim fade", role: "dialog", "aria-modal": "true", "aria-labelledby": `pz-${def.id}` });
  const backdrop = deps.asset?.(def.backdrop);
  if (backdrop) scrim.style.background = `linear-gradient(rgba(5,4,3,.55),rgba(5,4,3,.8)),url('${backdrop}') center/cover`;
  // Never taller than the stage: the body scrolls and the footer (the confirm button)
  // always stays on screen, whatever the puzzle's state or the text size.
  // It widens with the text size (larger text, wider panel), so rows of choices and the
  // petition's wheels keep their shape instead of wrapping into towers.
  const panel = el("div", { class: "panel pz-panel" });
  const head = el("div", { style: "flex:none;display:flex;align-items:flex-start;justify-content:space-between;gap:16px" }, [
    el("div", { class: "center-col", style: "gap:6px" }, [
      el("span", { class: "lbl" }, t(def.kind === "almanac" ? "almanac.label" : "puzzle.label")),
      el("h2", { class: "ttl", id: `pz-${def.id}` }, t(def.titleKey)),
      def.promptKey ? el("p", { class: "bd mut pz-prompt" }, t(def.promptKey)) : null,
    ]),
    el("div", { style: "display:flex;gap:8px" }, [
      hintPill(def, deps),
      el("button", { class: "rb", type: "button", "aria-label": t("common.close"), onclick: () => close(false) },
        [el("span", { html: "✕", style: "color:var(--cream-2);font-size:calc(18px * var(--ui-scale))" })]),
    ]),
  ]);
  const body = el("div", { class: "pz-body", style: "flex:1 1 auto;min-height:0;overflow:auto" });
  const feedback = el("div", { class: "bd", style: "min-height:22px;color:var(--danger)", role: "status" });
  const footer = el("div", { class: "pz-foot", style: "flex:none;display:flex;justify-content:flex-end;gap:12px;align-items:center" }, [feedback]);
  // A reference card (an almanac page, the master's glossary) sits above the controls.
  // It folds away (a <details>) and starts folded where room is short: on a phone or
  // at a large text size the controls under it would otherwise be pushed out of sight.
  if (def.refKeys?.length) {
    const stage = document.getElementById("stage");
    const tight = !!stage?.classList.contains("small") ||
      parseFloat(getComputedStyle(stage ?? document.documentElement).getPropertyValue("--ui-scale-user") || "1") > 1.15;
    const parts = (text: string) => text.split(" · ").flatMap((p, i) =>
      [...(i ? [" · "] : []), p.length <= 22 ? el("span", { class: "nw" }, p) : p]);
    const ref = el("details", { class: "pz-ref" }, [
      el("summary", { class: "lbl" }, def.refTitleKey ? t(def.refTitleKey) : t("puzzle.ref")),
      el("ul", {}, def.refKeys.map((k) => el("li", {}, parts(t(k))))),
    ]) as HTMLDetailsElement;
    ref.open = !tight;
    body.append(ref);
  }
  // Lookups the player needs on hand: the almanac opens over the puzzle.
  if (def.almanac && deps.openAlmanac) footer.append(el("button", { class: "btn2", type: "button", onclick: () => deps.openAlmanac!() }, t("puzzle.lock.almanac")));
  panel.append(head, body, footer);
  scrim.append(panel);
  const under = [...host.querySelectorAll<HTMLElement>(":scope > .scrim")].filter((x) => !x.inert);
  under.forEach((x) => { x.inert = true; });
  host.append(scrim);
  // When the body scrolls, fade its lower edge so hidden controls are not a surprise.
  const more = () => body.classList.toggle("more", body.scrollTop + body.clientHeight < body.scrollHeight - 4);
  body.addEventListener("scroll", more);
  const bodyRO = new ResizeObserver(more);
  bodyRO.observe(body);
  // Start keyboard focus on the puzzle itself, not behind it.
  // (A spin button — the petition wheels — comes before the buttons beside it.)
  setTimeout(() => (body.querySelector<HTMLElement>("[role='spinbutton']") ?? body.querySelector<HTMLElement>("button, input, select") ?? footer.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true }), 0);

  // Esc closes only the topmost puzzle (the almanac can sit on top of the lock).
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && isTop(host, scrim)) close(false); };
  window.addEventListener("keydown", onKey);
  let closed = false;
  let solved = false;
  const offAbort = onAbort(() => { solved = false; close(false); });
  function close(ok: boolean) {
    // Once solved, Esc or ✕ during the success flash must not count as giving up.
    if (closed || (solved && !ok)) return;
    closed = true;
    offAbort();
    bodyRO.disconnect();
    under.forEach((x) => { x.inert = false; });
    window.removeEventListener("keydown", onKey);
    scrim.remove();
    resolve(ok);
  }
  return { scrim, panel, body, footer, feedback, close, markSolved: () => { solved = true; } };
}

/** Rebuilding a puzzle's controls after a press would drop keyboard focus to the
 *  page; put it back on the control at the same position. */
export function keepFocus(fn: () => void): () => void {
  return () => {
    const a = document.activeElement as HTMLElement | null;
    const root = a?.closest<HTMLElement>(".pz-body");
    const SEL = "button, [role='spinbutton']";
    const i = root ? Array.from(root.querySelectorAll<HTMLElement>(SEL)).indexOf(a as HTMLElement) : -1;
    fn();
    if (root && i >= 0 && !a!.isConnected) {
      const after = root.querySelectorAll<HTMLElement>(SEL);
      after[Math.min(i, after.length - 1)]?.focus({ preventScroll: true });
    }
  };
}

/** Settings → reduce motion (also set from the OS) turns the wrong-answer shakes off. */
export const motionOK = (): boolean => getComputedStyle(document.documentElement).getPropertyValue("--motion").trim() !== "0";

export function isTop(host: HTMLElement, scrim: HTMLElement): boolean {
  // A menu opened from inside the puzzle (the hint panel) sits above it: Esc is its.
  if (host.querySelector(":scope > .view")) return false;
  const all = host.querySelectorAll(":scope > .scrim");
  return all[all.length - 1] === scrim;
}

/** Set a status line so screen readers read it even when the text repeats: clear it,
 *  then write it on the next frame. */
export function setStatus(node: HTMLElement, text: string, color: string): void {
  node.style.color = color;
  node.textContent = "";
  requestAnimationFrame(() => { node.textContent = text; });
}
export const withNote = (text: string, deps: PuzzleDeps): string => { const n = deps.wrongNote?.(); return n ? `${text} ${n}` : text; };

export function solvedFlash(s: Shell, deps: PuzzleDeps): void {
  s.markSolved();
  setStatus(s.feedback, t("puzzle.solved"), "var(--gold-bright)");
  deps.sound?.("chime");
  setTimeout(() => s.close(true), deps.tuning.ui.puzzleCloseMs);
}
export function wrong(s: Shell, deps: PuzzleDeps, key?: string, extra?: string): void {
  setStatus(s.feedback, withNote(t(key ?? "puzzle.wrong") + (extra ? ` ${extra}` : ""), deps), "var(--danger)");
  deps.onWrong?.();
  deps.sound?.("thud");
  if (motionOK()) s.panel.animate(
    [{ transform: "translateX(0)" }, { transform: "translateX(-8px)" }, { transform: "translateX(8px)" }, { transform: "translateX(0)" }],
    { duration: 260 }
  );
}

export type Tile = { labelKey: string; img?: string; glyph?: string };
export function tileFace(tile: Tile, deps: PuzzleDeps, glyphOnly = false): (HTMLElement | string)[] {
  const out: (HTMLElement | string)[] = [];
  const img = deps.asset?.(tile.img);
  if (img) out.push(el("img", { src: img, alt: "", style: "width:34px;height:96px;object-fit:cover;border:1px solid rgba(214,178,104,.4)" }));
  if (tile.glyph) out.push(el("span", { class: "sr", style: `font-size:${glyphOnly ? 40 : 30}px;color:var(--gold-bright);${glyphOnly ? "font-family:serif;min-width:44px;text-align:center" : ""}`, "aria-hidden": "true" }, tile.glyph));
  if (!glyphOnly) out.push(t(tile.labelKey));
  return out;
}
