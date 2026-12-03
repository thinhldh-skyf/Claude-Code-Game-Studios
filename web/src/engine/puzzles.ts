// Data-driven puzzles. Each kind renders into a modal and resolves true (solved)
// or false (cancelled). The Game runs the puzzle's onSolve/onFail actions.
import type {
  AlmanacPuzzle,
  AnyPuzzle,
  AssemblePuzzle,
  CounterPuzzle,
  DivinationPuzzle,
  SearchPuzzle,
  IncensePuzzle,
  RotatePuzzle,
  WheelsPuzzle,
  ChoosePuzzle,
  CodeLockPuzzle,
  FormPuzzle,
  MatchPuzzle,
  RevealPuzzle,
  SequencePuzzle,
  TuningPuzzle,
} from "./types";
import { t } from "./i18n";
import { el, clear, onAbort } from "./dom";
import { monthGrid, paperCard, yearName, zodiacTable } from "./calendar";
import { angleSketchSvg } from "./closeup";
import { paintIncense } from "./scene";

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
  /** Settings → softer scares: puzzles skip their own stings. */
  reduceScare?: boolean;
}

/** The puzzle's "Hỏi bà" button: the same incense pill as the HUD (not a ☰, which
 *  reads as a menu), so the cost is in sight. Repainted with the HUD's. */
function hintPill(def: { id: string }, deps: PuzzleDeps): HTMLButtonElement | null {
  if (!deps.onHint) return null;
  const b = el("button", { class: "hintpill pz-hint", type: "button", onclick: () => deps.onHint!(def.id) }) as HTMLButtonElement;
  const [n, cap] = deps.incense?.() ?? [0, 0];
  paintIncense(b, n, cap);
  return b;
}

export function openPuzzle(host: HTMLElement, def: AnyPuzzle, deps: PuzzleDeps): Promise<boolean> {
  switch (def.kind) {
    case "codelock": return codelock(host, def, deps);
    case "sequence": return sequence(host, def, deps);
    case "choose": return choose(host, def, deps);
    case "match": return match(host, def, deps);
    case "tuning": return tuning(host, def, deps);
    case "reveal": return reveal(host, def, deps);
    case "form": return form(host, def, deps);
    case "assemble": return assemble(host, def, deps);
    case "incense": return incense(host, def, deps);
    case "counter": return counter(host, def, deps);
    case "wheels": return wheels(host, def, deps);
    case "rotate": return rotate(host, def, deps);
    case "almanac": return almanac(host, def, deps);
    case "divination": return divination(host, def, deps);
    case "search": return search(host, def, deps);
  }
}

// ---- shared modal shell ----
interface Shell {
  scrim: HTMLElement;
  panel: HTMLElement;
  body: HTMLElement;
  footer: HTMLElement;
  feedback: HTMLElement;
  close: (ok: boolean) => void;
  markSolved: () => void;
}

function shell(host: HTMLElement, def: AnyPuzzle, deps: PuzzleDeps, resolve: (v: boolean) => void): Shell {
  const scrim = el("div", { class: "scrim fade", role: "dialog", "aria-modal": "true", "aria-labelledby": `pz-${def.id}` });
  const backdrop = deps.asset?.(def.backdrop);
  if (backdrop) scrim.style.background = `linear-gradient(rgba(5,4,3,.55),rgba(5,4,3,.8)),url('${backdrop}') center/cover`;
  // Never taller than the stage: the body scrolls and the footer (the confirm button)
  // always stays on screen, whatever the puzzle's state or the text size.
  const panel = el("div", { class: "panel", style: "width:860px;max-width:94%;max-height:684px;padding:26px 32px;display:flex;flex-direction:column;gap:16px" });
  const head = el("div", { style: "flex:none;display:flex;align-items:flex-start;justify-content:space-between;gap:16px" }, [
    el("div", { class: "center-col", style: "gap:6px" }, [
      el("span", { class: "lbl" }, t(def.kind === "almanac" ? "almanac.label" : "puzzle.label")),
      el("h2", { class: "ttl", id: `pz-${def.id}` }, t(def.titleKey)),
      def.promptKey ? el("p", { class: "bd mut", style: "max-width:620px" }, t(def.promptKey)) : null,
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
function keepFocus(fn: () => void): () => void {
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
const motionOK = (): boolean => getComputedStyle(document.documentElement).getPropertyValue("--motion").trim() !== "0";

function isTop(host: HTMLElement, scrim: HTMLElement): boolean {
  // A menu opened from inside the puzzle (the hint panel) sits above it: Esc is its.
  if (host.querySelector(":scope > .view")) return false;
  const all = host.querySelectorAll(":scope > .scrim");
  return all[all.length - 1] === scrim;
}

/** Set a status line so screen readers read it even when the text repeats: clear it,
 *  then write it on the next frame. */
function setStatus(node: HTMLElement, text: string, color: string): void {
  node.style.color = color;
  node.textContent = "";
  requestAnimationFrame(() => { node.textContent = text; });
}
const withNote = (text: string, deps: PuzzleDeps): string => { const n = deps.wrongNote?.(); return n ? `${text} ${n}` : text; };

function solvedFlash(s: Shell, deps: PuzzleDeps): void {
  s.markSolved();
  setStatus(s.feedback, t("puzzle.solved"), "var(--gold-bright)");
  deps.sound?.("chime");
  setTimeout(() => s.close(true), 650);
}
function wrong(s: Shell, deps: PuzzleDeps, key?: string, extra?: string): void {
  setStatus(s.feedback, withNote(t(key ?? "puzzle.wrong") + (extra ? ` ${extra}` : ""), deps), "var(--danger)");
  deps.onWrong?.();
  deps.sound?.("thud");
  if (motionOK()) s.panel.animate(
    [{ transform: "translateX(0)" }, { transform: "translateX(-8px)" }, { transform: "translateX(8px)" }, { transform: "translateX(0)" }],
    { duration: 260 }
  );
}

// ---- codelock ----
function codelock(host: HTMLElement, def: CodeLockPuzzle, deps: PuzzleDeps): Promise<boolean> {
  if (def.stage) return stageLock(host, def, deps);
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const digits = Array(def.digits).fill(0);
    const wheels = el("div", { style: "display:flex;gap:12px;justify-content:center;margin:8px 0" });
    // Digit index -> group label shown above its first wheel (e.g. "ngày", "tháng").
    const groupStart = new Map<number, string>();
    let gi = 0;
    for (const g of def.groups ?? []) { groupStart.set(gi, g.labelKey); gi += g.size; }
    const render0 = () => {
      clear(wheels);
      digits.forEach((d, idx) => {
        if (idx > 0 && groupStart.has(idx)) wheels.append(el("span", { class: "sr", style: "align-self:center;font-size:44px;color:var(--gold);padding:0 4px" }, "·"));
        wheels.append(el("div", { class: "center-col", style: "align-items:center;gap:6px" }, [
          el("span", { class: "lbl", style: `min-height:16px;visibility:${groupStart.has(idx) ? "visible" : "hidden"}` }, groupStart.has(idx) ? t(groupStart.get(idx)) : "·"),
          el("button", { class: "btn2", style: "height:34px;padding:0 14px", type: "button", "aria-label": "+",
            onclick: () => { digits[idx] = (d + 1) % 10; render(); } }, "▲"),
          el("div", { class: "sr", style: "width:72px;height:96px;display:grid;place-items:center;font-size:52px;color:#1c1208;border-radius:8px;background:linear-gradient(180deg,#8a6a2a,#ecd08c 50%,#8a6a2a)" }, String(d)),
          el("button", { class: "btn2", style: "height:34px;padding:0 14px", type: "button", "aria-label": "-",
            onclick: () => { digits[idx] = (d + 9) % 10; render(); } }, "▼"),
        ]));
      });
    };
    const render = keepFocus(render0);
    render();
    const clues = el("div", { style: "display:flex;gap:14px;flex-wrap:wrap;margin-bottom:12px" },
      (def.clues ?? []).map((c) =>
        el("div", { class: "panel", style: "flex:1;min-width:220px;padding:14px 16px;display:flex;flex-direction:column;gap:8px" }, [
          el("span", { class: "lbl" }, t(c.titleKey)),
          el("p", { class: "bd" }, t(c.bodyKey)),
        ])
      )
    );
    s.body.append(clues, wheels);
    s.footer.insertBefore(
      el("button", { class: "btn", type: "button", onclick: () => {
        if (digits.join("") === def.solution) solvedFlash(s, deps);
        else wrong(s, deps, def.wrongKey);
      } }, t("puzzle.try")),
      s.footer.firstChild
    );
  });
}

/** The gate lock drawn as the lock itself: the padlock fills the stage and each brass
 *  wheel turns in its own window (click the top half / bottom half, scroll, or arrows). */
function stageLock(host: HTMLElement, def: CodeLockPuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const st = def.stage!;
    const scrim = el("div", { class: "scrim fade lockstage", role: "dialog", "aria-modal": "true", "aria-label": t(def.titleKey) });
    const bg = deps.asset?.(def.backdrop);
    if (bg) scrim.style.background = `url('${bg}') center/cover`;
    const digits = Array(def.digits).fill(0);
    let closed = false, solved = false;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && isTop(host, scrim)) close(false); };
    window.addEventListener("keydown", onKey);
    function close(ok: boolean) {
      if (closed || (solved && !ok)) return;
      closed = true;
      window.removeEventListener("keydown", onKey);
      scrim.remove();
      resolve(ok);
    }
    const feedback = el("p", { class: "bd", role: "status", style: "margin:0;min-height:22px;color:var(--danger);text-align:center;text-shadow:0 1px 8px #000" });
    const wheelEls: HTMLElement[] = [];
    const paint = () => wheelEls.forEach((w, i) => {
      const d = digits[i];
      w.setAttribute("aria-valuenow", String(d));
      w.querySelector(".lw-prev")!.textContent = String((d + 9) % 10);
      w.querySelector(".lw-cur")!.textContent = String(d);
      w.querySelector(".lw-next")!.textContent = String((d + 1) % 10);
    });
    const turn = (i: number, by: number) => { digits[i] = (digits[i] + by + 10) % 10; deps.sound?.("click"); paint(); };
    st.wheels.forEach((pos, i) => {
      const w = el("div", {
        class: "lockwheel", role: "spinbutton", tabindex: "0", "aria-valuemin": "0", "aria-valuemax": "9",
        "aria-label": t("puzzle.lock.wheel", { n: i + 1 }), style: `left:${pos.x}px;top:${pos.y}px`,
      }, [
        el("button", { type: "button", class: "lw-up", tabindex: "-1", "aria-hidden": "true", title: t("puzzle.lock.up", { n: i + 1 }), onclick: () => turn(i, 1) }),
        el("span", { class: "lw-prev", "aria-hidden": "true" }), el("span", { class: "lw-cur", "aria-hidden": "true" }), el("span", { class: "lw-next", "aria-hidden": "true" }),
        el("button", { type: "button", class: "lw-down", tabindex: "-1", "aria-hidden": "true", title: t("puzzle.lock.down", { n: i + 1 }), onclick: () => turn(i, -1) }),
      ]);
      w.addEventListener("wheel", (e) => { e.preventDefault(); turn(i, e.deltaY > 0 ? 1 : -1); }, { passive: false });
      w.addEventListener("keydown", (e) => {
        if (e.key === "ArrowUp") { e.preventDefault(); turn(i, 1); }
        if (e.key === "ArrowDown") { e.preventDefault(); turn(i, -1); }
      });
      // Swipe up / down on touch screens.
      let y0 = 0;
      w.addEventListener("touchstart", (e) => { y0 = e.touches[0].clientY; }, { passive: true });
      w.addEventListener("touchend", (e) => { const dy = e.changedTouches[0].clientY - y0; if (Math.abs(dy) > 18) turn(i, dy < 0 ? 1 : -1); });
      wheelEls.push(w);
      scrim.append(w);
    });
    paint();
    const tryBtn = el("button", { class: "btn", type: "button", onclick: () => {
      if (digits.join("") === def.solution) {
        solved = true;
        setStatus(feedback, t("puzzle.solved"), "var(--gold-bright)");
        deps.sound?.("chime");
        setTimeout(() => close(true), 650);
      } else {
        setStatus(feedback, withNote(t(def.wrongKey ?? "puzzle.wrong"), deps), "var(--danger)");
        deps.onWrong?.(); deps.sound?.("thud");
        if (motionOK()) wheelEls.forEach((w) => w.animate([{ translate: "0 0" }, { translate: "-5px 0" }, { translate: "5px 0" }, { translate: "0 0" }], { duration: 240 }));
      }
    } }, t("puzzle.try"));
    scrim.append(
      el("div", { class: "lockfoot" }, [
        tryBtn, feedback,
        el("span", { style: "font-size:calc(13px * var(--ui-scale));color:var(--muted);text-shadow:0 1px 6px #000" }, t("puzzle.lock.how")),
      ]),
      el("div", { class: "lock-top" }, [
        el("div", { class: "center-col", style: "gap:4px" }, [el("span", { class: "lbl" }, t("puzzle.label")), el("h2", { class: "ttl" }, t(def.titleKey))]),
        el("div", { style: "display:flex;gap:10px" }, [
          hintPill(def, deps),
          el("button", { class: "rb", type: "button", "aria-label": t("common.close"), onclick: () => close(false) },
            [el("span", { html: "✕", style: "color:var(--cream-2);font-size:calc(18px * var(--ui-scale))" })]),
        ]),
      ]),
      st.noteKey ? el("div", { class: "panel", style: "position:absolute;left:40px;bottom:30px;width:310px;padding:16px 20px;display:flex;flex-direction:column;gap:6px" }, [
        el("span", { class: "lbl" }, t(st.noteTitleKey ?? "hud.journal")),
        el("p", { class: "bd", style: "font-size:calc(15px * var(--ui-scale))" }, t(st.noteKey)),
        st.warnKey ? el("span", { style: "font-size:calc(14px * var(--ui-scale));color:var(--danger)" }, t(st.warnKey)) : null,
      ]) : el("span"),
      deps.openAlmanac ? el("button", { class: "btn2", type: "button", style: "position:absolute;right:40px;bottom:30px", onclick: () => deps.openAlmanac!() }, t("puzzle.lock.almanac")) : el("span"),
    );
    host.append(scrim);
    (wheelEls[0] as HTMLElement).focus({ preventScroll: true });
  });
}

// ---- sequence / assemble (order items) ----
function orderPuzzle(host: HTMLElement, def: SequencePuzzle | AssemblePuzzle, deps: PuzzleDeps): Promise<boolean> {
  if ("layout" in def && def.layout === "swap") return swapPuzzle(host, def, deps);
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const tiles = "tiles" in def ? def.tiles : def.pieces;
    // Cabinet drawers show only the carved character: the player reads it off the
    // almanac's back cover. The name stays available to screen readers.
    const glyphOnly = "glyphOnly" in def && !!def.glyphOnly;
    const picked: string[] = [];
    const pool = el("div", { style: "display:flex;gap:10px;flex-wrap:wrap;justify-content:center" });
    // One fixed box per answer slot, so the panel never grows as the player picks.
    const slots = el("div", { style: "display:flex;gap:10px;flex-wrap:nowrap;justify-content:center;padding:12px;border:1px dashed rgba(214,178,104,.4)" });
    const render0 = () => {
      clear(pool); clear(slots);
      tiles.forEach((tile) => {
        const used = picked.includes(tile.id);
        pool.append(el("button", { class: "opt", style: `width:auto;${used ? "opacity:.35;pointer-events:none" : ""}`, type: "button",
          "aria-label": glyphOnly ? t(tile.labelKey) : undefined, "aria-disabled": used,
          onclick: () => {
            if (used) return; // a used tile only looks disabled; Enter still reaches it
            if (picked.length < def.solution.length) { picked.push(tile.id); render(); }
            pool.querySelector<HTMLElement>("button:not([aria-disabled='true'])")?.focus({ preventScroll: true });
          } }, tileFace(tile, deps, glyphOnly)));
      });
      for (let idx = 0; idx < def.solution.length; idx++) {
        const id = picked[idx];
        const tile = id ? tiles.find((x) => x.id === id) : undefined;
        slots.append(tile
          ? el("button", { class: "opt on", style: "width:auto;flex:0 1 auto;min-width:0", type: "button",
              "aria-label": `${idx + 1}. ${t(tile.labelKey)}`,
              onclick: () => { picked.splice(idx, 1); render(); } },
              [el("span", { class: "n" }, [el("span", {}, String(idx + 1))]), ...tileFace(tile, deps, glyphOnly)])
          : el("div", { class: "opt", "aria-hidden": "true", style: "width:auto;flex:0 1 auto;justify-content:center;opacity:.45;border-style:dashed;min-width:64px" },
              [el("span", { class: "n" }, [el("span", {}, String(idx + 1))])]));
      }
    };
    const render = keepFocus(render0);
    render();
    s.body.append(slots, el("div", { class: "orn", style: "margin:12px 0" }, [el("i"), el("b"), el("i")]), pool);
    s.footer.insertBefore(
      el("button", { class: "btn", type: "button", onclick: () => {
        const sol = def.solution;
        if (picked.length === sol.length && picked.every((v, idx) => v === sol[idx])) { solvedFlash(s, deps); return; }
        // Say what kind of wrong it was, never which tile goes where: a trap tile, the
        // right ones in the wrong order, or not the right ones.
        const seq = def as SequencePuzzle; // (assemble puzzles share this view but have neither key)
        const trap = picked.find((id) => seq.trapKeys?.[id]);
        const sameSet = picked.length === sol.length && [...picked].sort().join() === [...sol].sort().join();
        wrong(s, deps, trap ? seq.trapKeys![trap] : sameSet && seq.orderKey ? seq.orderKey : def.wrongKey);
      } }, t("puzzle.confirm")),
      s.footer.firstChild
    );
  });
}

/** Tablets on an altar: all stand in a row; pick one, then another, and they trade places. */
function swapPuzzle(host: HTMLElement, def: SequencePuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const order = def.tiles.map((x) => x.id);
    let sel: number | null = null;
    const row = el("div", { role: "list", style: "display:flex;gap:18px;justify-content:center;align-items:flex-end;padding:6px 0" });
    const render = () => {
      clear(row);
      order.forEach((id, i) => {
        const tile = def.tiles.find((x) => x.id === id)!;
        const img = deps.asset?.(tile.img);
        const on = sel === i;
        row.append(el("div", { role: "listitem", class: "center-col", style: "align-items:center;gap:8px" }, [
          el("button", {
            type: "button", class: "tablet" + (on ? " on" : ""), "aria-pressed": on,
            "aria-label": t("puzzle.swap.tile", { n: i + 1, name: t(tile.labelKey) }),
            onclick: () => {
              if (sel === null) sel = i;
              else if (sel === i) sel = null;
              else { [order[sel], order[i]] = [order[i], order[sel]]; sel = null; deps.sound?.("wood"); }
              render();
              row.querySelectorAll<HTMLElement>(".tablet")[i]?.focus({ preventScroll: true }); // keyboard stays put
            },
          }, [img ? el("img", { src: img, alt: "" }) : el("span"),
              // The name carved down the tablet's face, so no two tablets look alike.
              tile.carveKey ? el("span", { class: "carve", "aria-hidden": "true" }, t(tile.carveKey)) : null]),
          el("b", { class: "sr", style: "font-size:calc(18px * var(--ui-scale));color:var(--ember);white-space:nowrap" }, t(tile.labelKey)),
          el("span", { class: "lbl", style: "font-size:calc(11px * var(--ui-scale))" }, t(def.slotLabelKey ?? "puzzle.swap.place", { n: i + 1 })),
        ]));
      });
    };
    render();
    s.body.append(el("p", { class: "bd mut", style: "text-align:center;margin:0 0 10px" }, t("puzzle.swap.how")), row);
    s.footer.insertBefore(el("button", { class: "btn", type: "button", onclick: () => {
      if (order.every((v, i) => v === def.solution[i])) solvedFlash(s, deps);
      else if (def.mirrorKey && [...order].reverse().every((v, i) => v === def.solution[i])) wrong(s, deps, def.mirrorKey);
      else wrong(s, deps, def.wrongKey);
    } }, t("puzzle.confirm")), s.footer.firstChild);
  });
}
type Tile = { labelKey: string; img?: string; glyph?: string };
function tileFace(tile: Tile, deps: PuzzleDeps, glyphOnly = false): (HTMLElement | string)[] {
  const out: (HTMLElement | string)[] = [];
  const img = deps.asset?.(tile.img);
  if (img) out.push(el("img", { src: img, alt: "", style: "width:34px;height:96px;object-fit:cover;border:1px solid rgba(214,178,104,.4)" }));
  if (tile.glyph) out.push(el("span", { class: "sr", style: `font-size:${glyphOnly ? 40 : 30}px;color:var(--gold-bright);${glyphOnly ? "font-family:serif;min-width:44px;text-align:center" : ""}`, "aria-hidden": "true" }, tile.glyph));
  if (!glyphOnly) out.push(t(tile.labelKey));
  return out;
}
const sequence = orderPuzzle as (h: HTMLElement, d: SequencePuzzle, p: PuzzleDeps) => Promise<boolean>;
const assemble = orderPuzzle as (h: HTMLElement, d: AssemblePuzzle, p: PuzzleDeps) => Promise<boolean>;

// ---- choose ----
function choose(host: HTMLElement, def: ChoosePuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const opts = el("div", { style: "display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px" });
    def.options.forEach((o) => {
      opts.append(el("button", { class: "opt", type: "button", style: "justify-content:center", onclick: () => {
        if (o.id === def.answer) solvedFlash(s, deps);
        else wrong(s, deps, def.wrongKeys?.[o.id] ?? def.wrongKey);
      } }, t(o.labelKey)));
    });
    s.body.append(opts);
  });
}

// ---- divination (pray, then cast two coins) ----
type Cast = "thanh" | "am" | "tieu";
function divination(host: HTMLElement, def: DivinationPuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const pick: Record<string, string> = {};
    let log: Cast[] = [];
    const rows = el("div", { class: "div-rows" });
    const casts = el("ol", { class: "div-log", "aria-label": t("puzzle.div.log") });
    const render0 = () => {
      clear(rows);
      def.rows.forEach((r) => {
        const group = el("div", { role: "group", "aria-label": t(r.labelKey), class: "div-opts" });
        r.options.forEach((o) => {
          const on = pick[r.id] === o.id;
          group.append(el("button", { class: "opt" + (on ? " on" : ""), type: "button", "aria-pressed": on,
            onclick: () => { pick[r.id] = o.id; render(); } }, t(o.labelKey)));
        });
        rows.append(el("div", { class: "div-row" }, [el("span", { class: "lbl" }, t(r.labelKey)), group]));
      });
      clear(casts);
      for (let i = 0; i < def.casts; i++) {
        const c = log[i];
        casts.append(el("li", { class: "div-cast" + (c ? ` ${c}` : "") }, [
          el("span", { class: "lbl" }, t(def.castLabelKey, { n: i + 1 })),
          el("span", { class: "coins", "aria-hidden": "true" }, c === "thanh" ? "◐ ◑" : c === "am" ? "● ●" : c === "tieu" ? "○ ○" : "· ·"),
          el("b", {}, t(c ? `puzzle.div.${c}` : "puzzle.div.none")),
        ]));
      }
    };
    const render = keepFocus(render0);
    render();
    const img = deps.asset?.(def.img);
    s.body.append(el("div", { class: "div-wrap" }, [
      img ? el("img", { class: "div-tray", src: img, alt: "" }) : null,
      el("div", { class: "div-side" }, [rows, casts]),
    ]));
    s.footer.insertBefore(el("button", { class: "btn", type: "button", onclick: () => {
      if (def.rows.some((r) => !pick[r.id])) { setStatus(s.feedback, t(def.pickKey ?? "puzzle.div.pick"), "var(--muted)"); return; }
      if (log.length && log[log.length - 1] !== "thanh") log = []; // a refusal or a laugh starts the casting over
      const res: Cast = pick[def.refuseRow] !== def.answer[def.refuseRow] ? "am"
        : def.rows.every((r) => pick[r.id] === def.answer[r.id]) ? "thanh" : "tieu";
      log.push(res);
      deps.sound?.("coin");
      render();
      if (res === "thanh") {
        if (log.length >= def.casts) { solvedFlash(s, deps); return; }
        setStatus(s.feedback, t(def.thanhKey, { n: log.length, of: def.casts }), "var(--gold-bright)");
      } else wrong(s, deps, res === "am" ? def.amKey : def.tieuKey);
    } }, t("puzzle.div.cast")), s.footer.firstChild);
  });
}

// ---- search (sweep a flashlight over the dark) ----
function search(host: HTMLElement, def: SearchPuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    // Clicking a spot looks at it (its line in the feedback) and marks or unmarks it;
    // the answer is the set of marked spots, confirmed with the button. Decoys cost
    // nothing to look at, but a wrong set is a wrong attempt.
    const marked = new Set<string>();
    const scared = new Set<string>();
    const targets = def.spots.filter((p) => p.target);
    const beamR = def.beam ?? 11;
    let beam: [number, number] | null = null; // % of the picture; null = switched off
    const box = el("div", { class: "srch" });
    const img = deps.asset?.(def.img);
    if (img) box.style.backgroundImage = `url('${img}')`;
    if (def.prints?.length) {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 100 56.25");
      svg.setAttribute("preserveAspectRatio", "none");
      svg.setAttribute("class", "srch-prints");
      svg.setAttribute("aria-hidden", "true");
      for (const [x, y, a] of def.prints) {
        const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
        g.setAttribute("transform", `translate(${x} ${y * 0.5625}) rotate(${a})`);
        g.innerHTML = '<ellipse cx="0" cy="0" rx=".55" ry="1.15"/><ellipse cx="0" cy="-1.55" rx=".42" ry=".5"/>';
        svg.append(g);
      }
      box.append(svg);
    }
    const dark = el("canvas", { class: "srch-dark", "aria-hidden": "true" }) as HTMLCanvasElement;
    box.append(dark);
    let ctx: CanvasRenderingContext2D | null = null;
    const count = el("span", { class: "lbl srch-count", "aria-live": "polite" });
    let shown = "";
    const setCount = () => {
      const text = t(def.countKey, { n: marked.size, of: targets.length });
      if (text !== shown) { shown = text; count.textContent = text; } // announce changes only
    };
    // One paint per frame however many pointer moves arrive.
    let queued = 0;
    const paint = () => {
      queued = 0;
      const w = box.clientWidth, h = box.clientHeight;
      if (!w || !h) return;
      if (dark.width !== w || dark.height !== h) { dark.width = w; dark.height = h; ctx = null; }
      const c = ctx ?? (ctx = dark.getContext("2d"));
      if (!c) return;
      c.globalCompositeOperation = "source-over";
      c.clearRect(0, 0, w, h);
      c.fillStyle = "rgba(2,1,1,.97)";
      c.fillRect(0, 0, w, h);
      c.globalCompositeOperation = "destination-out";
      const hole = (x: number, y: number, r: number, soft: number) => {
        const cx = (x / 100) * w, cy = (y / 100) * h, R = (r / 100) * w;
        const g = c.createRadialGradient(cx, cy, R * soft, cx, cy, R);
        g.addColorStop(0, "rgba(0,0,0,1)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        c.fillStyle = g;
        c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.fill();
      };
      for (const p of def.spots) if (marked.has(p.id)) hole(p.x, p.y, p.r * 1.6, 0.35);
      if (beam) hole(beam[0], beam[1], beamR, 0.45);
    };
    const schedule = () => { if (!queued) queued = requestAnimationFrame(paint); };
    const aim = (x: number, y: number) => { beam = [x, y]; schedule(); };
    box.addEventListener("pointermove", (e) => {
      const b = box.getBoundingClientRect();
      aim(((e.clientX - b.left) / b.width) * 100, ((e.clientY - b.top) / b.height) * 100);
    });
    box.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") { beam = null; schedule(); } });
    def.spots.forEach((p) => {
      const b = el("button", { class: "srch-spot", type: "button", "aria-label": t(p.labelKey), "aria-pressed": "false",
        style: `left:${p.x}%;top:${p.y}%;width:${p.r * 2}%;height:${((p.r * 2) / 56.25) * 100}%`,
        onfocus: () => aim(p.x, p.y),
        onclick: () => {
          aim(p.x, p.y);
          const on = !marked.has(p.id);
          if (on) marked.add(p.id); else marked.delete(p.id);
          b.classList.toggle("marked", on);
          b.setAttribute("aria-pressed", String(on));
          setCount();
          schedule();
          // A spot can hide a scare the first time the light falls on it.
          if (p.scareKey && !scared.has(p.id) && !deps.reduceScare) {
            scared.add(p.id);
            deps.sound?.("sting");
            if (motionOK()) s.panel.animate([{ transform: "translate(0,0)" }, { transform: "translate(-6px,3px)" }, { transform: "translate(6px,-3px)" }, { transform: "translate(0,0)" }], { duration: 300 });
            setStatus(s.feedback, t(p.scareKey), "var(--danger)");
            return;
          }
          if (on) deps.sound?.("rustle");
          setStatus(s.feedback, t(p.foundKey), "var(--cream-2)");
        } }) as HTMLButtonElement;
      box.append(b);
    });
    s.body.append(box);
    s.footer.insertBefore(count, s.footer.firstChild);
    s.footer.append(el("button", { class: "btn", type: "button", onclick: () => {
      if (marked.size !== targets.length) { setStatus(s.feedback, t("puzzle.search.need", { of: targets.length }), "var(--muted)"); return; }
      const wrongs = [...marked].filter((id) => !targets.some((p) => p.id === id)).length;
      if (!wrongs) { solvedFlash(s, deps); return; }
      wrong(s, deps, def.wrongKey, t("puzzle.search.left", { n: wrongs }));
    } }, t("puzzle.confirm")));
    setCount();
    new ResizeObserver(schedule).observe(box);
    schedule();
  });
}

// ---- match (left -> right) ----
function match(host: HTMLElement, def: MatchPuzzle, deps: PuzzleDeps): Promise<boolean> {
  if (def.layout === "slots") return matchSlots(host, def, deps);
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const assign: Record<string, string> = {};
    const grid = el("div", { style: "display:flex;flex-direction:column;gap:10px" });
    const render0 = () => {
      clear(grid);
      def.left.forEach((l) => {
        const row = el("div", { style: "display:flex;align-items:center;gap:14px" }, [
          el("div", { class: "bd", style: "width:220px;display:flex;align-items:center;gap:10px" }, [
            l.glyph ? el("span", { class: "pz-glyph", "aria-hidden": "true" }, l.glyph) : null,
            t(l.labelKey),
          ]),
          el("span", { style: "color:var(--gold)" }, "→"),
        ]);
        const choices = el("div", { role: "group", "aria-label": t(l.labelKey), style: "display:flex;gap:8px;flex-wrap:wrap" });
        def.right.forEach((r) => {
          const on = assign[l.id] === r.id;
          choices.append(el("button", {
            class: "opt" + (on ? " on" : ""), style: "width:auto;padding:6px 14px", type: "button",
            "aria-pressed": on, "aria-label": `${t(l.labelKey)}: ${t(r.labelKey)}`,
            onclick: () => { assign[l.id] = r.id; render(); },
          }, [
            r.swatch ? el("span", { style: `width:16px;height:16px;border-radius:50%;background:${r.swatch};border:1px solid rgba(255,255,255,.4)` }) : null,
            t(r.labelKey),
          ]));
        });
        row.append(choices);
        grid.append(row);
      });
    };
    const render = keepFocus(render0);
    render();
    s.body.append(grid);
    s.footer.insertBefore(
      el("button", { class: "btn", type: "button", onclick: () => {
        const ok = def.left.every((l) => assign[l.id] === def.solution[l.id]);
        if (ok) solvedFlash(s, deps); else wrong(s, deps, def.wrongKey);
      } }, t("puzzle.confirm")),
      s.footer.firstChild
    );
  });
}

/** The circled characters of a scroll as a row of slots: pick one, then a meaning from
 *  the pool. Picking a meaning moves on to the next empty slot. */
function matchSlots(host: HTMLElement, def: MatchPuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const assign: Record<string, string> = {};
    let sel = def.left[0].id;
    const slots = el("div", { class: "mslots", role: "group", "aria-label": t(def.titleKey) });
    const pool = el("div", { class: "mpool", role: "group", "aria-label": t("puzzle.match.pool") });
    const render0 = () => {
      clear(slots); clear(pool);
      def.left.forEach((l) => {
        const r = def.right.find((x) => x.id === assign[l.id]);
        const on = sel === l.id;
        slots.append(el("button", { type: "button", class: "mslot" + (on ? " on" : "") + (r ? " filled" : ""), "aria-pressed": on,
          "aria-label": `${t(l.labelKey)}: ${r ? t(r.labelKey) : t("puzzle.match.empty")}`,
          onclick: () => { sel = l.id; render(); } }, [
          l.glyph ? el("span", { class: "pz-glyph", "aria-hidden": "true" }, l.glyph) : null,
          el("span", { class: "mslot-val", "aria-hidden": "true" }, r ? t(r.labelKey) : "…"),
        ]));
      });
      def.right.forEach((r) => {
        pool.append(el("button", { type: "button", class: "opt", style: "width:auto;padding:6px 14px",
          "aria-label": t("puzzle.match.put", { what: t(r.labelKey), where: t(def.left.find((l) => l.id === sel)!.labelKey) }),
          onclick: () => {
            assign[sel] = r.id;
            const next = def.left.find((l) => !assign[l.id]);
            if (next) sel = next.id;
            render();
          } }, t(r.labelKey)));
      });
    };
    const render = keepFocus(render0);
    render();
    s.body.append(slots, el("p", { class: "bd mut", style: "text-align:center;margin:10px 0 6px" }, t("puzzle.match.how")), pool);
    s.footer.insertBefore(el("button", { class: "btn", type: "button", onclick: () => {
      if (def.left.every((l) => assign[l.id] === def.solution[l.id])) solvedFlash(s, deps); else wrong(s, deps, def.wrongKey);
    } }, t("puzzle.confirm")), s.footer.firstChild);
  });
}

// ---- tuning (slider to target) ----
function tuning(host: HTMLElement, def: TuningPuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const readout = el("div", { class: "bd", style: "text-align:center;font-size:calc(22px * var(--ui-scale));color:var(--gold-bright);min-height:30px" });
    const range = el("input", { type: "range", min: "0", max: "100", value: "0", style: "width:100%" }) as HTMLInputElement;
    const clarity = el("div", { style: "height:10px;border-radius:5px;background:#201611;overflow:hidden" }, [
      el("div", { class: "clr", style: "height:100%;width:0;background:linear-gradient(90deg,var(--red),var(--gold-bright))" }),
    ]);
    const update = () => {
      const v = Number(range.value);
      const dist = Math.abs(v - def.target);
      const clear01 = Math.max(0, 1 - dist / 40);
      (clarity.firstChild as HTMLElement).style.width = `${Math.round(clear01 * 100)}%`;
      readout.textContent = dist <= def.tolerance ? t("puzzle.tuning.clear") : t("puzzle.tuning.static");
      if (dist <= def.tolerance) { range.disabled = true; solvedFlash(s, deps); }
    };
    range.addEventListener("input", update);
    s.body.append(
      def.dialLabelKey ? el("p", { class: "bd mut", style: "text-align:center" }, t(def.dialLabelKey)) : el("div"),
      readout, el("div", { style: "height:10px" }), range, el("div", { style: "height:8px" }), clarity
    );
  });
}

// ---- reveal on the picture itself: tilt the lamp in the scene until its beam lies
// along the angle copied from the window sill ----
function stageReveal(host: HTMLElement, def: RevealPuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const st = def.stage!;
    const scrim = el("div", { class: "scrim fade lockstage wellstage", role: "dialog", "aria-modal": "true", "aria-label": t(def.titleKey) });
    const bg = deps.asset?.(st.bg);
    if (bg) scrim.style.background = `url('${bg}') center/cover`;
    let v = st.start;
    let closed = false, solved = false;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && isTop(host, scrim)) close(false); };
    window.addEventListener("keydown", onKey);
    function close(ok: boolean) {
      if (solved) ok = true; // after solving, ✕ and Esc mean "continue" too
      if (closed) return;
      closed = true;
      window.removeEventListener("keydown", onKey);
      scrim.remove();
      resolve(ok);
    }
    const [lx, ly, lw, lh] = st.lampBox;
    const [px, py] = st.pivot;
    // The water is veiled: what lies down there shows only when the lamp is right.
    const veil = st.water
      ? el("div", { "aria-hidden": "true", style: `position:absolute;left:${st.water[0] - st.water[2]}px;top:${st.water[1] - st.water[3]}px;width:${st.water[2] * 2}px;height:${st.water[3] * 2}px;border-radius:50%;` +
          "background:radial-gradient(ellipse at center,rgba(4,6,8,.94) 0%,rgba(4,6,8,.9) 55%,rgba(4,6,8,0) 100%);transition:opacity 1.1s ease" })
      : null;
    // The beam: a soft cone from the flame, drawn under the lamp.
    const beam = el("div", { "aria-hidden": "true", style: "position:absolute;width:520px;height:120px;transform-origin:0 50%;pointer-events:none;mix-blend-mode:screen;" +
      "background:linear-gradient(90deg,rgba(255,206,120,.55),rgba(255,180,90,.18) 60%,rgba(255,170,80,0));clip-path:polygon(0 46%,100% 0,100% 100%,0 54%);filter:blur(3px)" });
    const lamp = el("img", { src: deps.asset?.(st.lamp) ?? "", alt: "", "aria-hidden": "true", draggable: "false",
      style: `position:absolute;left:${lx}px;top:${ly}px;width:${lw}px;height:${lh}px;transform-origin:${px - lx}px ${py - ly}px;pointer-events:none` });
    // The angle Minh copied off the sill, laid over the picture at the flame: the rim
    // line going left, the cut at the copied angle, and the arc between them.
    const ref = el("div", { "aria-hidden": "true", style: "position:absolute;left:0;top:0;width:1280px;height:720px;pointer-events:none" });
    const tiltAt = (a: number) => st.tilt[0] + (a - st.min) * (st.tilt[1] - st.tilt[0]) / (st.max - st.min);
    const flameAt = (deg: number): [number, number] => {
      const r = deg * Math.PI / 180, dx = st.flame[0] - px, dy = st.flame[1] - py;
      return [px + dx * Math.cos(r) - dy * Math.sin(r), py + dx * Math.sin(r) + dy * Math.cos(r)];
    };
    const target = def.refAngle ?? def.angleTarget;
    const paint = () => {
      const tilt = tiltAt(v);
      lamp.style.transform = `rotate(${tilt}deg)`;
      const [fx, fy] = flameAt(tilt);
      // v is the angle between the rim line and the beam, as cut on the sill.
      beam.style.left = `${fx}px`; beam.style.top = `${fy - 60}px`;
      beam.style.transform = `rotate(${st.rimDir - v}deg)`;
      const rad = (d: number) => d * Math.PI / 180;
      const a = rad(st.rimDir - target), b = rad(st.rimDir), L = 300, R = 150, arcR = 46;
      const ex = fx + Math.cos(a) * L, ey = fy + Math.sin(a) * L;
      const bx = fx + Math.cos(b) * R, by = fy + Math.sin(b) * R;
      const sx = fx + Math.cos(b) * arcR, sy = fy + Math.sin(b) * arcR, ax = fx + Math.cos(a) * arcR, ay = fy + Math.sin(a) * arcR;
      ref.innerHTML = `<svg width="1280" height="720" viewBox="0 0 1280 720">` +
        `<g stroke="#f3e2b8" stroke-linecap="round" fill="none" opacity=".85" style="filter:drop-shadow(0 0 3px #000)">` +
        `<line x1="${fx}" y1="${fy}" x2="${bx}" y2="${by}" stroke-width="2"/>` +
        `<line x1="${fx}" y1="${fy}" x2="${ex}" y2="${ey}" stroke-width="2.5" stroke-dasharray="10 8"/>` +
        `<path d="M ${sx} ${sy} A ${arcR} ${arcR} 0 0 0 ${ax} ${ay}" stroke-width="1.6"/></g></svg>`;
      // The caption sits on a dark plate above the middle of the copied line (clear
      // of the water), in text that follows the text-size setting.
      caption.style.left = `${fx + Math.cos(a) * 150}px`; caption.style.top = `${fy + Math.sin(a) * 150 - 18}px`;
      // The slider runs the way the lamp turns: right / up tips it into the well; the
      // spoken value rises with it and also gives the angle, as the sill gives it.
      const tipIn = Math.round(st.max - v);
      knob.setAttribute("aria-valuenow", String(tipIn));
      knob.setAttribute("aria-valuetext", t("puzzle.well.value", { k: tipIn, m: st.max - st.min, n: Math.round(v) }));
    };
    const turn = (d: number) => { if (solved) return; v = Math.max(st.min, Math.min(st.max, v + d)); paint(); };
    const caption = el("div", { class: "wellcap", "aria-hidden": "true" }, t(def.refCaptionKey ?? "puzzle.reveal.ref"));
    // Keyboard / screen reader: a slider. Mouse: drag anywhere on the picture or use the
    // wheel. Touch: drag, or the two buttons.
    const knob = el("div", { class: "wellknob", role: "slider", tabindex: "0", "aria-label": t("puzzle.well.lamp"),
      "aria-valuemin": "0", "aria-valuemax": String(st.max - st.min) }, [el("span", { "aria-hidden": "true" }, t("puzzle.well.knob"))]);
    knob.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); turn(-2); }
      if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); turn(2); }
      if (e.key === "PageUp") { e.preventDefault(); turn(-10); }
      if (e.key === "PageDown") { e.preventDefault(); turn(10); }
      if (e.key === "Home") { e.preventDefault(); turn(st.max - v); }
      if (e.key === "End") { e.preventDefault(); turn(st.min - v); }
    });
    const drag = el("div", { "aria-hidden": "true", style: "position:absolute;left:0;top:110px;width:1280px;height:470px;cursor:grab;touch-action:none" });
    let dragX: number | null = null;
    drag.addEventListener("pointerdown", (e) => { dragX = e.clientX; drag.setPointerCapture(e.pointerId); drag.style.cursor = "grabbing"; });
    drag.addEventListener("pointermove", (e) => {
      if (dragX === null) return;
      const fit = Number(getComputedStyle(document.getElementById("stage") ?? document.body).getPropertyValue("--fit")) || 1;
      const dx = (e.clientX - dragX) / fit;
      if (Math.abs(dx) >= 4) { turn(-dx / 4); dragX = e.clientX; } // drag right: the lamp tips towards the well
    });
    const end = () => { dragX = null; drag.style.cursor = "grab"; };
    drag.addEventListener("pointerup", end); drag.addEventListener("pointercancel", end);
    drag.addEventListener("wheel", (e) => { e.preventDefault(); turn(e.deltaY > 0 ? -2 : 2); }, { passive: false });
    const feedback = el("p", { class: "bd", role: "status", style: "margin:0;min-height:22px;color:var(--danger);text-align:right;text-shadow:0 1px 8px #000,0 0 3px #000" });
    // Same text twice in a row is not re-read by screen readers: clear, then set.
    const say = (txt: string, color: string) => setStatus(feedback, txt, color);
    const shine = el("button", { class: "btn", type: "button", onclick: () => {
      if (solved) return;
      if (Math.abs(v - def.angleTarget) <= def.tolerance) {
        solved = true;
        if (veil) veil.style.opacity = "0";
        say(t(def.revealKey), "var(--gold-bright)");
        deps.sound?.("chime");
        // The reflection stays as long as the player wants to look: the controls lock
        // and Soi becomes Continue.
        // Nothing left to tilt: the tilt row, the how-to and the hint button go away,
        // and the lit water brightens so the reflection reads.
        tiltRow.style.display = "none"; how.style.display = "none";
        if (hintBtn) hintBtn.disabled = true;
        knob.setAttribute("aria-disabled", "true"); knob.tabIndex = -1; drag.style.pointerEvents = "none";
        if (st.water) {
          const [cx, cy, rx, ry] = st.water;
          const glow = el("div", { "aria-hidden": "true", style: `position:absolute;left:${cx - rx}px;top:${cy - ry}px;width:${rx * 2}px;height:${ry * 2}px;border-radius:50%;pointer-events:none;mix-blend-mode:screen;opacity:0;transition:opacity 1.4s ease;` +
            "background:radial-gradient(ellipse at 50% 55%,rgba(140,185,255,.38),rgba(90,140,235,.16) 45%,rgba(0,0,0,0) 72%)" });
          scrim.insertBefore(glow, beam);
          requestAnimationFrame(() => { glow.style.opacity = "1"; });
        }
        shine.disabled = false; shine.textContent = t("common.continue");
        shine.onclick = () => close(true);
        shine.focus({ preventScroll: true });
      } else {
        say(withNote(t(def.wrongKey ?? "puzzle.wrong"), deps), "var(--danger)");
        deps.onWrong?.(); deps.sound?.("thud");
        if (motionOK()) lamp.animate([{ translate: "0 0" }, { translate: "-4px 2px" }, { translate: "4px -2px" }, { translate: "0 0" }], { duration: 260 });
      }
    } }, t(def.confirmKey ?? "puzzle.confirm"));
    // On a soft dark plate so the feedback reads over the picture.
    const controls = el("div", { style: "position:absolute;right:24px;bottom:16px;width:500px;box-sizing:border-box;padding:12px 14px;display:flex;flex-direction:column;align-items:flex-end;gap:10px;background:radial-gradient(ellipse at 70% 60%,rgba(8,5,3,.72),rgba(8,5,3,.45) 70%,rgba(8,5,3,0));border-radius:6px" });
    const tiltBtn = (d: number, key: string, glyph: string) => el("button", { class: "rb", type: "button", "aria-label": t(key),
      onclick: () => turn(d) }, [el("span", { style: "color:var(--gold);font-size:calc(20px * var(--ui-scale))" }, glyph)]);
    const tiltRow = el("div", { style: "display:flex;gap:12px;align-items:center" }, [tiltBtn(3, "puzzle.well.back", "‹"), knob, tiltBtn(-3, "puzzle.well.in", "›")]);
    const how = el("span", { style: "width:100%;text-align:right;font-size:calc(15px * var(--ui-scale));color:var(--cream-2);text-shadow:0 1px 6px #000,0 0 2px #000" }, t(st.howKey ?? "puzzle.well.how"));
    const hintBtn = hintPill(def, deps);
    scrim.append(
      ...(veil ? [veil] : []), beam, lamp, ref, caption, drag,
      el("div", { class: "lock-top" }, [
        el("div", { class: "center-col", style: "gap:4px;max-width:720px" }, [
          el("span", { class: "lbl" }, t("puzzle.label")), el("h2", { class: "ttl" }, t(def.titleKey)),
          def.promptKey ? el("p", { class: "bd", style: "margin:0;text-shadow:0 1px 8px #000" }, t(def.promptKey)) : null,
        ]),
        el("div", { style: "display:flex;gap:10px" }, [
          hintBtn,
          el("button", { class: "rb", type: "button", "aria-label": t("common.close"), onclick: () => close(false) },
            [el("span", { html: "✕", style: "color:var(--cream-2);font-size:calc(18px * var(--ui-scale))" })]),
        ]),
      ]),
      // Bottom right, clear of the water, so what shows down there isn't covered.
      // Tilting on one row, Soi on its own row below, so a missed tap on › never
      // counts as a wrong attempt.
      controls,
    );
    controls.append(tiltRow, shine, feedback, how);
    paint();
    host.append(scrim);
    knob.focus({ preventScroll: true });
  });
}

// ---- reveal (angle a lamp until the hidden thing shows) ----
function reveal(host: HTMLElement, def: RevealPuzzle, deps: PuzzleDeps): Promise<boolean> {
  if (def.stage) return stageReveal(host, def, deps);
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const commit = !!def.commit;
    const text = el("div", { class: "sr", style: "text-align:center;font-size:40px;letter-spacing:.3em;filter:blur(8px);opacity:.2;transition:all .15s;color:var(--flame);min-height:60px" });
    const max = def.max ?? 100;
    const range = el("input", { type: "range", min: "0", max: String(max), value: "0", style: "width:100%", "aria-label": t(commit ? "puzzle.reveal.dial" : "puzzle.reveal.hint") }) as HTMLInputElement;
    const deg = def.unit === "deg";
    const dial = deg ? el("div", { style: "position:relative;width:240px;height:130px;margin:0 auto;overflow:hidden" }) : null;
    // In commit mode no number is shown: the dial is matched to the sketch by eye.
    const readout = deg && !commit ? el("div", { class: "sr", style: "text-align:center;font-size:calc(26px * var(--ui-scale));color:var(--gold-bright)" }) : null;
    const drawDial = (v: number) => {
      if (!dial) return;
      clear(dial);
      dial.append(el("div", { style: "position:absolute;left:0;right:0;top:10px;height:240px;border-radius:50%;border:2px solid rgba(214,178,104,.5);box-sizing:border-box" }));
      dial.append(el("div", { style: "position:absolute;left:0;right:0;bottom:0;height:3px;background:rgba(214,178,104,.6)" }));
      // 0° points right along the well rim, 180° points left.
      dial.append(el("div", { style: `position:absolute;left:120px;bottom:0;width:110px;height:3px;background:var(--flame);box-shadow:0 0 14px var(--flame);transform-origin:0 50%;transform:rotate(${-v}deg)` }));
      dial.append(el("div", { style: "position:absolute;left:112px;bottom:-8px;width:16px;height:16px;border-radius:50%;background:var(--gold)" }));
      if (readout) readout.textContent = `${Math.round(v)}°`;
    };
    let revealed = false;
    const ok = () => Math.abs(Number(range.value) - def.angleTarget) <= def.tolerance;
    const update = () => {
      const v = Number(range.value);
      drawDial(v);
      if (commit) return; // nothing gives the answer away while turning
      const dist = Math.abs(v - def.angleTarget);
      const clar = Math.max(0, 1 - dist / 50);
      text.style.filter = `blur(${(1 - clar) * 10}px)`;
      text.style.opacity = String(0.15 + clar * 0.85);
      if (ok() && !revealed) {
        revealed = true;
        s.footer.insertBefore(
          el("button", { class: "btn", type: "button", onclick: () => solvedFlash(s, deps) }, t("puzzle.record")),
          s.footer.firstChild
        );
      }
    };
    range.addEventListener("input", update);
    text.textContent = t(def.revealKey);
    drawDial(0);
    const controls = el("div", { class: "center-col", style: "gap:10px;flex:1" }, [
      ...(dial ? [dial] : []), ...(readout ? [readout] : []),
      el("p", { class: "bd mut", style: "text-align:center" }, t(commit ? "puzzle.reveal.dial" : "puzzle.reveal.hint")), range,
    ]);
    const ref = def.refAngle !== undefined
      ? el("div", { class: "center-col", style: "align-items:center;gap:6px;padding:10px;background:linear-gradient(180deg,#efe3c6,#ddcba4);flex:none" }, [
          el("span", { html: angleSketchSvg(def.refAngle, 240, 148) }),
          el("span", { style: "font:400 calc(18px * var(--ui-scale)) var(--hand);color:#2a1d10" }, t(def.refCaptionKey ?? "puzzle.reveal.ref")),
        ])
      : null;
    if (commit) {
      text.style.visibility = "hidden";
      s.body.append(el("div", { style: "display:flex;gap:24px;align-items:center" }, [...(ref ? [ref] : []), controls]), text);
      s.footer.insertBefore(el("button", { class: "btn", type: "button", onclick: () => {
        if (ok()) {
          text.style.visibility = "visible"; text.style.filter = "none"; text.style.opacity = "1";
          solvedFlash(s, deps);
        } else wrong(s, deps, def.wrongKey);
      } }, t(def.confirmKey ?? "puzzle.confirm")), s.footer.firstChild);
    } else {
      s.body.append(text, el("div", { style: "height:14px" }), controls);
    }
  });
}

// ---- form (fill fields) ----
function form(host: HTMLElement, def: FormPuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const inputs: Record<string, HTMLInputElement> = {};
    const grid = el("div", { style: "display:flex;flex-direction:column;gap:12px" });
    def.fields.forEach((f) => {
      const inp = el("input", {
        type: "text", placeholder: f.placeholderKey ? t(f.placeholderKey) : "",
        inputmode: f.format === "dm" ? "numeric" : undefined,
        class: "pz-input",
        style: "flex:1;min-width:0;height:44px;padding:0 14px;background:rgba(10,6,4,.7);border:1px solid rgba(214,178,104,.5);color:var(--cream);font-family:var(--serif);font-size:calc(20px * var(--ui-scale))",
      }) as HTMLInputElement;
      inputs[f.id] = inp;
      grid.append(el("label", { style: "display:flex;align-items:center;gap:14px" }, [
        el("span", { class: "bd", style: "width:300px;flex:none" }, t(f.labelKey)), inp,
      ]));
    });
    s.body.append(grid);
    grid.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); s.footer.querySelector<HTMLButtonElement>(".btn")?.click(); }
    });
    // Case-, accent- and punctuation-insensitive: "GIỜ TÝ", "gio ty", "Giờ Tý." all match.
    const norm = (x: string) =>
      x.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    // A day/month: the first two numbers, whatever stands between them.
    const dm = (x: string) => { const m = x.match(/(\d{1,2})\D+(\d{1,2})/); return m ? `${+m[1]}/${+m[2]}` : null; };
    const right = (f: typeof def.fields[number]) => {
      const raw = inputs[f.id].value;
      if (f.format === "dm") { const v = dm(raw); return v !== null && [f.answer, ...(f.accept ?? [])].some((a) => dm(a) === v); }
      const v = norm(raw);
      return [f.answer, ...(f.accept ?? [])].some((a) => norm(a) === v);
    };
    s.footer.insertBefore(
      el("button", { class: "btn", type: "button", onclick: () => {
        const bad = def.fields.filter((f) => !right(f));
        for (const f of def.fields) inputs[f.id].setAttribute("aria-invalid", String(bad.includes(f)));
        if (def.perField) for (const f of def.fields) if (!bad.includes(f)) {
          const inp = inputs[f.id]; inp.readOnly = true; inp.classList.add("ok");
        }
        if (!bad.length) solvedFlash(s, deps);
        else if (def.perField) {
          wrong(s, deps, def.wrongKey, t("puzzle.form.left", { n: bad.length }));
          inputs[bad[0].id].focus({ preventScroll: true });
        } else wrong(s, deps, def.wrongKey);
      } }, t(def.submitKey ?? "puzzle.confirm")),
      s.footer.firstChild
    );
  });
}

// ---- incense (choose a bowl and a number of sticks) ----
function incense(host: HTMLElement, def: IncensePuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    let bowl = "";
    let count = 0;
    const bowls = el("div", { style: "display:grid;grid-template-columns:repeat(3,1fr);gap:12px" });
    const sticks = el("div", { style: "display:flex;gap:10px;justify-content:center;flex-wrap:wrap" });
    const render0 = () => {
      clear(bowls); clear(sticks);
      def.bowls.forEach((b) => bowls.append(el("button", {
        class: "opt" + (bowl === b.id ? " on" : ""), type: "button", style: "justify-content:center;flex-direction:column;gap:6px;min-height:96px",
        "aria-pressed": bowl === b.id, onclick: () => { bowl = b.id; render(); },
      }, [el("span", { style: "width:64px;height:28px;border-radius:0 0 32px 32px;background:linear-gradient(#b08a3e,#5a3e16);display:block" }), t(b.labelKey)])));
      for (let n = 1; n <= def.maxSticks; n++) {
        sticks.append(el("button", {
          class: "opt" + (count === n ? " on" : ""), type: "button", style: "width:64px;justify-content:center;font-family:var(--serif);font-size:calc(22px * var(--ui-scale))",
          "aria-pressed": count === n, "aria-label": t("puzzle.incense.sticks", { n }), onclick: () => { count = n; render(); },
        }, String(n)));
      }
    };
    const render = keepFocus(render0);
    render();
    s.body.append(
      el("span", { class: "lbl" }, t("puzzle.incense.bowl")), el("div", { style: "height:8px" }), bowls,
      el("div", { style: "height:16px" }), el("span", { class: "lbl" }, t("puzzle.incense.count")), el("div", { style: "height:8px" }), sticks,
    );
    s.footer.insertBefore(el("button", { class: "btn", type: "button", onclick: () => {
      if (!bowl || !count) { setStatus(s.feedback, t("puzzle.incense.pick"), "var(--cream-2)"); return; }
      if (bowl === def.answer.bowl && count === def.answer.count) solvedFlash(s, deps);
      else wrong(s, deps, def.wrongKey);
    } }, t("puzzle.incense.light")), s.footer.firstChild);
  });
}

// ---- counter (tape counter: wind to a position, press play) ----
function counter(host: HTMLElement, def: CounterPuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const max = 10 ** def.digits;
    let pos = 0;
    const display = el("div", { class: "sr", style: "font-size:56px;letter-spacing:.2em;color:#1c1208;background:linear-gradient(180deg,#8a6a2a,#ecd08c 50%,#8a6a2a);padding:6px 22px;border-radius:6px;min-width:200px;text-align:center" });
    // What plays is a log: each line is read as it appears.
    const transcript = el("div", { class: "panel", role: "log", "aria-live": "polite", style: "padding:14px 18px;min-height:96px;display:flex;flex-direction:column;gap:6px" });
    const live = el("p", { class: "vh", "aria-live": "polite" });
    let annT = 0;
    const show = () => { display.textContent = String(pos).padStart(def.digits, "0"); };
    // The buttons keep focus, so the counter is read out, once a burst of presses stops.
    const step = (d: number) => {
      pos = (pos + d + max) % max; show();
      clearTimeout(annT); annT = window.setTimeout(() => setStatus(live, display.textContent ?? "", ""), 250);
    };
    const btn = (label: string, d: number, aria: string) =>
      el("button", { class: "btn2", type: "button", style: "height:44px;padding:0 14px", "aria-label": aria, onclick: () => step(d) }, label);
    show();
    s.body.append(
      def.coverKey ? el("p", { class: "bd", style: "text-align:center;font-family:var(--hand);font-size:calc(20px * var(--ui-scale));margin-bottom:12px" }, t(def.coverKey)) : el("div"),
      el("div", { style: "display:flex;align-items:center;justify-content:center;gap:8px" }, [
        btn("◀◀", -100, t("puzzle.counter.back100")), btn("◀", -10, t("puzzle.counter.back10")), btn("‹", -1, t("puzzle.counter.back1")),
        display,
        btn("›", 1, t("puzzle.counter.fwd1")), btn("▶", 10, t("puzzle.counter.fwd10")), btn("▶▶", 100, t("puzzle.counter.fwd100")),
      ]),
      el("div", { style: "height:14px" }), transcript, live,
    );
    transcript.append(el("p", { class: "bd mut" }, t("puzzle.counter.idle")));
    s.footer.insertBefore(el("button", { class: "btn", type: "button", onclick: () => {
      clear(transcript);
      if (pos === def.solution) { solvedFlash(s, deps); return; }
      const stop = def.stops.find((x) => x.value === pos);
      if (stop) {
        deps.sound?.("tape");
        stop.lineKeys.forEach((k) => transcript.append(el("p", { class: "bd", style: "font-family:var(--serif);font-size:calc(19px * var(--ui-scale));font-style:italic" }, t(k))));
        s.feedback.textContent = "";
      } else {
        transcript.append(el("p", { class: "bd mut", style: "font-style:italic" }, t(def.wrongKey ?? "puzzle.counter.static")));
        deps.sound?.("static");
      }
    } }, t("puzzle.counter.play")), s.footer.firstChild);
  });
}

// ---- wheels (rotating character wheels, e.g. a petition) ----
function wheels(host: HTMLElement, def: WheelsPuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const idx = def.columns.map((c) => c.start ?? 0);
    const row = el("div", { style: "display:flex;gap:10px;justify-content:center;flex-wrap:wrap" });
    // Each turn is read out ("Ngày (âm): 12 tháng Bảy"), since the buttons keep focus.
    const live = el("p", { class: "vh", "aria-live": "polite" });
    // Debounced, so a burst of presses is read once, at the value it stopped on.
    let annT = 0;
    const announce = (i: number) => {
      clearTimeout(annT);
      annT = window.setTimeout(() => setStatus(live, `${t(def.columns[i].labelKey)}: ${t(def.columns[i].options[idx[i]])}`, ""), 250);
    };
    // Typing digits on a wheel jumps to the option with that number (the date: "1","2" → 12).
    let typed = "", typedT = 0, typedCol = -1;
    const render0 = () => {
      clear(row);
      def.columns.forEach((c, i) => {
        const n = c.options.length;
        const turn = (d: number, say = true) => { idx[i] = (idx[i] + d + n) % n; render(); if (say) announce(i); };
        const jump = (to: number) => turn(to - idx[i], false);
        row.append(el("div", { class: "center-col wheelcol" }, [
          // Fixed height so a two-line label doesn't push its column out of line.
          el("span", { class: "lbl" }, t(c.labelKey)),
          // ▲ rolls the wheel up (the option below comes to the middle) — the same way
          // ArrowUp goes and the gate lock's wheels go. Out of the Tab order: the
          // spin button below does all of it from the keyboard.
          el("button", { class: "btn2", type: "button", tabindex: "-1", style: "height:32px;width:100%", "aria-label": t("puzzle.wheels.next", { col: t(c.labelKey) }), onclick: () => turn(1) }, "▲"),
          // The wheel itself is a spin button: Up/Down one step, PageUp/PageDown five,
          // Home/End the ends, digits jump. Its value is read when it changes.
          el("div", { class: "sr wheelval", role: "spinbutton", tabindex: "0", "aria-label": t(c.labelKey),
            "aria-valuenow": String(idx[i] + 1), "aria-valuemin": "1", "aria-valuemax": String(n), "aria-valuetext": t(c.options[idx[i]]),
            // Another wheel starts a new number (the same wheel is re-focused after every
            // re-render, so only a change of column clears it); a late ▲/▼ announcement
            // is dropped.
            onfocus: () => { if (typedCol !== i) { typed = ""; clearTimeout(typedT); typedCol = i; } clearTimeout(annT); },
            onkeydown: (ev: Event) => {
              const e = ev as KeyboardEvent;
              const k = e.key;
              if (k === "ArrowUp" || k === "ArrowRight") { e.preventDefault(); turn(1, false); }
              else if (k === "ArrowDown" || k === "ArrowLeft") { e.preventDefault(); turn(-1, false); }
              else if (k === "PageUp") { e.preventDefault(); turn(5, false); }
              else if (k === "PageDown") { e.preventDefault(); turn(-5, false); }
              else if (k === "Home") { e.preventDefault(); jump(0); }
              else if (k === "End") { e.preventDefault(); jump(n - 1); }
              else if (/^[0-9]$/.test(k)) {
                e.preventDefault();
                clearTimeout(typedT); typed += k; typedT = window.setTimeout(() => { typed = ""; }, 900);
                const hit = c.options.findIndex((o) => (t(o).match(/\d+/) ?? [""])[0] === typed);
                if (hit >= 0) jump(hit);
              }
            },
            }, [
            el("span", { class: "wheelnb", "aria-hidden": "true" }, t(c.options[(idx[i] - 1 + n) % n])),
            el("b", {}, t(c.options[idx[i]])),
            el("span", { class: "wheelnb", "aria-hidden": "true" }, t(c.options[(idx[i] + 1) % n])),
          ]),
          el("button", { class: "btn2", type: "button", tabindex: "-1", style: "height:32px;width:100%", "aria-label": t("puzzle.wheels.prev", { col: t(c.labelKey) }), onclick: () => turn(-1) }, "▼"),
        ]));
      });
    };
    const render = keepFocus(render0);
    render();
    // How to drive it from the keyboard; it names the controls, not any answer.
    const keys = el("p", { class: "bd mut", style: "margin:4px 0 0;text-align:center;font-size:calc(13px * var(--ui-scale))" }, t("puzzle.wheels.keys"));
    s.body.append(row, keys, live);
    s.footer.insertBefore(el("button", { class: "btn", type: "button", onclick: () => {
      const badCols = def.solution.map((v, i) => (idx[i] !== v ? i : -1)).filter((i) => i >= 0);
      if (!badCols.length) { solvedFlash(s, deps); return; }
      // Nearly right: say where the ink ran, so a careful player isn't left guessing.
      // Mostly wrong: say only that, so the columns can't be found one by one for free.
      wrong(s, deps, def.wrongKey, badCols.length <= 2
        ? t("puzzle.wheels.wrongcol", { col: t(def.columns[badCols[0]].labelKey) })
        : t("puzzle.wheels.wrongmany"));
    } }, t(def.submitKey ?? "puzzle.confirm")), s.footer.firstChild);
  });
}

// ---- rotate (turn pieces a quarter at a time until they match) ----
const SHAPES: Record<string, string> = {
  // Asymmetric bamboo-frame parts so every rotation looks different.
  head: "M50 12 C70 12 80 28 80 44 C80 60 68 70 56 72 L56 92 L44 92 L44 72 C32 70 22 60 22 44 C22 30 34 12 50 12 Z M50 12 L62 4",
  body: "M30 10 L70 10 L84 88 L16 88 Z M30 10 L50 50 L70 10 M50 50 L50 88",
  arms: "M6 30 L94 30 L94 40 L6 40 Z M6 30 L6 70 M94 40 L80 64",
  legs: "M40 8 L60 8 L60 20 L86 92 L72 92 L50 30 L30 92 L16 92 L40 20 Z",
};
function rotate(host: HTMLElement, def: RotatePuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const rot = def.pieces.map((p) => p.start % 4);
    const target = el("div", { style: "display:flex;gap:14px;justify-content:center;margin-bottom:6px" });
    const pieces = el("div", { style: "display:flex;gap:14px;justify-content:center;flex-wrap:wrap" });
    const svg = (shape: string, deg: number, color: string) =>
      el("span", { style: `display:block;width:110px;height:110px;transform:rotate(${deg}deg);transition:transform calc(.2s * var(--motion,1))`,
        html: `<svg viewBox="0 0 100 100" width="110" height="110" aria-hidden="true"><path d="${SHAPES[shape] ?? ""}" fill="none" stroke="${color}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/></svg>` });
    const render0 = () => {
      clear(target); clear(pieces);
      if (def.showTarget) {
        // The shadow on the wall is one standing figure, top to bottom, so its order
        // says nothing about which loose piece is which.
        const ORDER = ["head", "arms", "body", "legs"];
        const idx = def.pieces.map((_p, i) => i).sort((a, b) => ORDER.indexOf(def.pieces[a].shape ?? "") - ORDER.indexOf(def.pieces[b].shape ?? ""));
        const fig = el("div", { style: "display:flex;flex-direction:column;align-items:center;gap:2px;padding:14px 26px;background:radial-gradient(ellipse,#e8c98f,#a9844a);box-shadow:inset 0 0 24px rgba(60,30,10,.6)", "aria-hidden": "true" });
        idx.forEach((i) => {
          const p = def.pieces[i];
          fig.append(el("div", { style: "width:80px;height:72px;display:grid;place-items:center" },
            [p.shape ? el("span", { style: "display:block;width:110px;height:110px;transform:scale(.66)" }, [svg(p.shape, def.solution[i] * 90, "rgba(28,14,6,.85)")]) : el("span")]));
        });
        target.append(fig);
      }
      def.pieces.forEach((p, i) => {
        const ok = rot[i] === def.solution[i] % 4;
        const face = p.shape
          ? svg(p.shape, rot[i] * 90, "#e0b870")
          // A square cell, so the half-page fits whichever way it is turned.
          : el("div", { style: "width:250px;height:250px;display:grid;place-items:center" }, [
              el("div", { style: `width:240px;max-height:240px;box-sizing:border-box;padding:14px;background:linear-gradient(180deg,#e9dcbc,#d7c49b);color:#2b1d10;font-family:var(--serif);font-size:calc(18px * var(--ui-scale));line-height:1.35;transform:rotate(${rot[i] * 90}deg);transition:transform calc(.2s * var(--motion,1))` },
                (p.textKeys ?? []).map((k) => el("p", { style: "margin:0" }, t(k)))),
            ]);
        pieces.append(el("button", {
          type: "button", class: "opt", "aria-label": t("puzzle.rotate.pieceAt", { n: i + 1, deg: rot[i] * 90 }),
          style: `width:auto;justify-content:center;padding:10px;${def.markCorrect && ok ? "border-color:var(--gold-hi);box-shadow:0 0 18px rgba(236,202,130,.5)" : ""}`,
          onclick: () => { rot[i] = (rot[i] + 1) % 4; deps.sound?.("click"); render(); },
        }, [face]));
      });
    };
    const render = keepFocus(render0);
    render();
    if (def.showTarget) {
      // Shadow on the left, the loose pieces in a 2×2 grid beside it, so it fits the stage.
      pieces.style.cssText = "display:grid;grid-template-columns:repeat(2,auto);gap:14px;justify-content:center";
      s.body.append(el("div", { style: "display:flex;gap:36px;align-items:center;justify-content:center" }, [
        el("div", { class: "center-col", style: "align-items:center;gap:6px" }, [el("span", { class: "lbl" }, t("puzzle.rotate.shadow")), target]),
        el("div", { class: "center-col", style: "align-items:center;gap:8px" }, [el("p", { class: "bd mut", style: "margin:0" }, t("puzzle.rotate.hint")), pieces]),
      ]));
    } else {
      s.body.append(el("p", { class: "bd mut", style: "text-align:center;margin:8px 0" }, t("puzzle.rotate.hint")), pieces);
    }
    s.footer.insertBefore(el("button", { class: "btn", type: "button", onclick: () => {
      if (rot.every((r, i) => r === def.solution[i] % 4)) solvedFlash(s, deps); else wrong(s, deps, def.wrongKey);
    } }, t("puzzle.confirm")), s.footer.firstChild);
  });
}

// ---- almanac (a printed lunar calendar: pick year and month, read the small lunar
// day under the date yourself; the back cover has the twelve-animal table) ----
function almanac(host: HTMLElement, def: AlmanacPuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    // Opens on the month it is "now" in the story (Sept 1998), never on the answer.
    let y = Math.min(def.yearMax, Math.max(def.yearMin, def.startYear ?? def.yearMax));
    let m = def.startMonth ?? 1;
    let side: "front" | "back" = "front";
    const view = el("div", {});
    const flipBtn = el("button", { class: "btn2", type: "button" });
    // One live line that outlives the re-renders (a region rebuilt each time is never read).
    const live = el("p", { class: "vh", "aria-live": "polite" });
    const say = () => setStatus(live, `${yearName(y)} · ${t("almanac.monthSolar", { m })}`, "");
    const stepper = (label: string, value: string, on: (d: number) => void, aria: string) =>
      el("div", { style: "display:flex;align-items:center;gap:8px" }, [
        el("span", { class: "lbl", style: "min-width:54px" }, label),
        el("button", { class: "btn2", type: "button", style: "height:40px;width:44px;padding:0", "aria-label": t("almanac.prev", { what: aria }), onclick: () => on(-1) }, "‹"),
        el("b", { class: "sr", style: "min-width:64px;text-align:center;font-size:calc(24px * var(--ui-scale));color:var(--cream)" }, value),
        el("button", { class: "btn2", type: "button", style: "height:40px;width:44px;padding:0", "aria-label": t("almanac.next", { what: aria }), onclick: () => on(1) }, "›"),
      ]);
    const render0 = () => {
      clear(view);
      flipBtn.textContent = t(side === "front" ? "almanac.toBack" : "almanac.toFront");
      if (side === "back") {
        view.append(el("div", { style: "display:flex;justify-content:center" }, [paperCard([
          el("b", { style: "font:700 calc(18px * var(--ui-scale)) var(--serif);letter-spacing:.06em" }, t("cal.zodiac.title")),
          zodiacTable(),
        ], 700)]));
        return;
      }
      const shift = (dm: number) => {
        m += dm;
        if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; }
        y = Math.min(def.yearMax, Math.max(def.yearMin, y));
        deps.sound?.("page"); render(); say();
      };
      view.append(el("div", { style: "display:flex;gap:18px 28px;align-items:flex-start;justify-content:center;flex-wrap:wrap" }, [
        paperCard([
          el("div", { style: "display:flex;justify-content:space-between;align-items:baseline;gap:12px" }, [
            el("b", { style: "font:700 calc(18px * var(--ui-scale)) var(--serif);white-space:nowrap" }, t("almanac.head", { name: yearName(y) })),
            el("span", { style: "font:400 calc(14px * var(--ui-scale)) var(--sans);color:#5a4630" }, t("almanac.monthSolar", { m })),
          ]),
          monthGrid(y, m),
        ], 500),
        el("div", { class: "center-col", style: "gap:14px;width:250px" }, [
          el("span", { class: "lbl" }, t("almanac.pick")),
          stepper(t("almanac.year"), String(y), (d) => { y = Math.min(def.yearMax, Math.max(def.yearMin, y + d)); deps.sound?.("page"); render(); say(); }, t("almanac.year")),
          stepper(t("almanac.month"), String(m), shift, t("almanac.month")),
          el("p", { class: "bd mut", style: "font-size:calc(14px * var(--ui-scale))" }, t("almanac.howto")),
        ]),
      ]));
    };
    flipBtn.addEventListener("click", () => { side = side === "front" ? "back" : "front"; deps.sound?.("page"); render(); });
    const render = keepFocus(render0);
    render();
    s.body.append(view, live);
    s.footer.insertBefore(flipBtn, s.footer.firstChild);
  });
}
