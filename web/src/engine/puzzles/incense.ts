// Incense: the right bowl and number of sticks.
import type { IncensePuzzle } from "../types";
import { t } from "../i18n";
import { el, clear, onAbort } from "../dom";
import { hintPill, isTop, motionOK, shell, keepFocus, setStatus, solvedFlash, withNote, wrong, type PuzzleDeps } from "./shell";
import { inEllipse, incensePlantedSolved, incenseSolved } from "./check";

// ---- incense (choose a bowl and a number of sticks) ----
export function incense(host: HTMLElement, def: IncensePuzzle, deps: PuzzleDeps): Promise<boolean> {
  if (def.altar && def.bowls.every((b) => b.zone && b.tag)) return altar(host, def, deps);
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
      if (incenseSolved(def, bowl, count)) solvedFlash(s, deps);
      else wrong(s, deps, def.wrongKey);
    } }, t("puzzle.incense.light")), s.footer.firstChild);
  });
}

// ---- the altar: the bowls on the stage, sticks dragged into them ----

/** How long a wrong lighting leaves its sticks in before they are pulled out, ms (an
 *  effect, not a rule). */
const WRONG_SHOW_MS = 1400;

/** The altar fills the stage. The incense in the tray is dragged into a bowl (or a
 *  bowl is pressed, which plants one stick there); "Thắp" lights what is planted and
 *  is right only with the answer's count, all in the answer's bowl. */
function altar(host: HTMLElement, def: IncensePuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const a = def.altar!;
    const planted: Record<string, number> = Object.fromEntries(def.bowls.map((b) => [b.id, 0]));
    const total = () => Object.values(planted).reduce((x, y) => x + y, 0);
    let busy = false, closed = false, solved = false;

    const scrim = el("div", { class: "scrim fade altarstage", role: "dialog", "aria-modal": "true", "aria-labelledby": `pz-${def.id}` });
    const art = deps.asset?.(def.backdrop);
    const bg = el("div", { class: "al-bg", "aria-hidden": "true", style: art ? `background-image:url('${art}')` : "" });
    const shade = el("div", { class: "al-shade", "aria-hidden": "true" });
    const dark = el("div", { class: "al-dark", "aria-hidden": "true" });

    const top = el("div", { class: "dk-top" }, [
      el("div", { class: "center-col", style: "gap:4px" }, [
        el("span", { class: "lbl" }, a.placeKey ? `${t("puzzle.label")} · ${t(a.placeKey)}` : t("puzzle.label")),
        el("h2", { class: "ttl", id: `pz-${def.id}` }, t(def.titleKey)),
      ]),
      el("div", { style: "display:flex;gap:10px" }, [
        hintPill(def, deps),
        el("button", { class: "rb", type: "button", "aria-label": t("common.close"), onclick: () => close(false) },
          [el("span", { html: "✕", style: "color:var(--cream-2);font-size:calc(18px * var(--ui-scale))" })]),
      ]),
    ]);

    // Each bowl: a dashed ring on the painted bowl (a button: pressing it plants one
    // stick), the sticks standing in it, and its name below.
    const rings = new Map<string, HTMLButtonElement>();
    const stickBoxes = new Map<string, HTMLElement>();
    const parts: HTMLElement[] = [];
    for (const b of def.bowls) {
      const z = b.zone!;
      const ring = el("button", { class: "al-ring", type: "button", "data-bowl": b.id,
        style: `left:${z.x}px;top:${z.y}px;width:${z.w}px;height:${z.h}px`, onclick: () => plant(b.id) }) as HTMLButtonElement;
      const sticks = el("div", { class: "al-sticks", "aria-hidden": "true", style: `left:${z.x + z.w / 2}px;top:${z.y + z.h * 0.42}px` });
      const tag = el("div", { class: "hs al-tag", "aria-hidden": "true", style: `left:${b.tag!.x}px;top:${b.tag!.y}px` }, [
        el("div", { class: "p" }, [el("b", {}, t(b.labelKey)), b.subKey ? el("span", {}, t(b.subKey)) : null]),
      ]);
      rings.set(b.id, ring); stickBoxes.set(b.id, sticks);
      parts.push(sticks, ring, tag);
    }

    // The card: grandma's words, the rule, how many are in, and the two buttons.
    const count = el("span", { class: "al-count", role: "status" });
    const feedback = el("p", { class: "bd al-feedback", role: "status" });
    const lightBtn = el("button", { class: "btn", type: "button", onclick: () => light() }, t("puzzle.incense.light")) as HTMLButtonElement;
    const pullBtn = el("button", { class: "btn2", type: "button", onclick: () => pullAll() }, t("puzzle.incense.pull")) as HTMLButtonElement;
    const card = el("div", { class: "panel al-card" }, [
      el("div", { style: "display:flex;flex-direction:column;gap:8px" }, [
        el("span", { class: "lbl" }, t(a.quoteLabelKey)),
        el("p", { class: "ttl al-quote" }, t(a.quoteKey)),
        el("div", { class: "orn", "aria-hidden": "true" }, [el("i"), el("b"), el("i")]),
      ]),
      el("p", { class: "bd" }, t(a.ruleKey)),
      count,
      el("div", { style: "display:flex;gap:10px;flex-wrap:wrap" }, [lightBtn, pullBtn]),
      feedback,
    ]);

    // The tray: the incense, dragged from here into a bowl.
    const stickSrc = deps.asset?.(a.stickImg);
    const slot = el("div", { class: "slot on al-slot", "aria-hidden": "true" }, stickSrc ? [el("img", { src: stickSrc, alt: "", draggable: "false" })] : []);
    const tray = el("div", { class: "panel al-tray" }, [slot, el("span", { class: "al-sep", "aria-hidden": "true" }), el("span", { class: "al-trayt" }, t(a.trayKey))]);
    const ghost = el("img", { class: "al-ghost", src: stickSrc ?? "", alt: "", "aria-hidden": "true", draggable: "false" });
    ghost.hidden = true;

    scrim.append(bg, shade, ...parts, dark, top, card, tray, ghost);

    function paint(): void {
      for (const b of def.bowls) {
        const n = planted[b.id];
        const box = stickBoxes.get(b.id)!;
        while (box.children.length < n) box.append(el("i", { class: "al-stick" }));
        while (box.children.length > n) box.lastElementChild!.remove();
        [...box.children].forEach((c, i) => {
          const off = i - (n - 1) / 2;
          (c as HTMLElement).style.transform = `translateX(${off * 9}px) rotate(${off * 5}deg)`;
        });
        rings.get(b.id)!.setAttribute("aria-label", t("puzzle.incense.bowlAria", { bowl: t(b.labelKey), sub: b.subKey ? t(b.subKey) : "", n }));
      }
      count.textContent = t("puzzle.incense.planted", { n: total(), need: def.answer.count });
      lightBtn.disabled = busy || total() === 0;
      pullBtn.disabled = busy || total() === 0;
      scrim.dataset.planted = JSON.stringify(planted);
    }
    function plant(id: string): void {
      if (busy || closed) return;
      if (total() >= def.maxSticks) { setStatus(feedback, t("puzzle.incense.full", { n: def.maxSticks }), "var(--cream-2)"); return; }
      planted[id]++;
      deps.sound?.("click");
      feedback.textContent = "";
      paint();
    }
    function pullAll(): void {
      if (busy) return;
      for (const k of Object.keys(planted)) planted[k] = 0;
      feedback.textContent = "";
      paint();
    }
    function light(): void {
      if (busy || !total()) return;
      busy = true;
      scrim.classList.add("lit");
      if (incensePlantedSolved(def, planted)) {
        solved = true;
        setStatus(feedback, t("puzzle.solved"), "var(--gold-bright)");
        deps.sound?.("chime");
        paint();
        setTimeout(() => close(true), deps.tuning.ui.puzzleCloseMs);
        return;
      }
      setStatus(feedback, withNote(t(def.wrongKey ?? "puzzle.wrong"), deps), "var(--danger)");
      deps.onWrong?.();
      deps.sound?.("thud");
      // The lamp goes out for a moment (not with softer scares or less motion).
      if (!deps.reduceScare && motionOK()) dark.animate([{ opacity: 0 }, { opacity: 0.85, offset: 0.2 }, { opacity: 0.85, offset: 0.6 }, { opacity: 0 }], { duration: WRONG_SHOW_MS });
      paint();
      setTimeout(() => {
        if (closed) return;
        busy = false;
        scrim.classList.remove("lit");
        for (const k of Object.keys(planted)) planted[k] = 0;
        paint();
      }, WRONG_SHOW_MS);
    }

    // ---- drag from the tray ----
    let dragging = false, over: string | null = null;
    const toStage = (e: PointerEvent) => {
      const r = scrim.getBoundingClientRect();
      const k = r.width / scrim.offsetWidth || 1;
      return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
    };
    const bowlAt = (x: number, y: number) => def.bowls.find((b) => inEllipse(b.zone!, x, y))?.id ?? null;
    const moveGhost = (e: PointerEvent) => {
      const p = toStage(e);
      ghost.style.left = `${p.x - 60}px`; ghost.style.top = `${p.y - 100}px`;
      over = bowlAt(p.x, p.y);
      rings.forEach((r, id) => r.classList.toggle("over", id === over));
    };
    slot.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || busy) return;
      e.preventDefault();
      dragging = true; ghost.hidden = false; slot.classList.add("lift");
      slot.setPointerCapture(e.pointerId);
      moveGhost(e);
    });
    slot.addEventListener("pointermove", (e) => { if (dragging) moveGhost(e); });
    const drop = (e: PointerEvent, keep: boolean) => {
      if (!dragging) return;
      dragging = false; ghost.hidden = true; slot.classList.remove("lift");
      if (keep) { moveGhost(e); if (over) plant(over); }
      over = null;
      rings.forEach((r) => r.classList.remove("over"));
    };
    slot.addEventListener("pointerup", (e) => drop(e, true));
    slot.addEventListener("pointercancel", (e) => drop(e, false));

    // ---- open and close ----
    const under = [...host.querySelectorAll<HTMLElement>(":scope > .scrim")].filter((x) => !x.inert);
    under.forEach((x) => { x.inert = true; });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && isTop(host, scrim)) close(false); };
    window.addEventListener("keydown", onKey);
    const offAbort = onAbort(() => { solved = false; close(false); });
    function close(ok: boolean): void {
      if (closed || (solved && !ok)) return;
      closed = true;
      offAbort();
      under.forEach((x) => { x.inert = false; });
      window.removeEventListener("keydown", onKey);
      scrim.remove();
      resolve(ok);
    }
    paint();
    host.append(scrim);
    rings.get(def.bowls[0].id)!.focus({ preventScroll: true });
  });
}
