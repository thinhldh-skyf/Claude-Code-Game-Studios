// Reveal: an angle that brings hidden text into focus (a dial, or the lamp on the well).
import type { RevealPuzzle } from "../types";
import { t } from "../i18n";
import { el, clear } from "../dom";
import { angleSketchSvg } from "../closeup";
import { hintPill, shell, motionOK, isTop, setStatus, withNote, solvedFlash, wrong, type PuzzleDeps } from "./shell";
import { withinTolerance } from "./check";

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
      if (withinTolerance(v, def.angleTarget, def.tolerance)) {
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
    const how = el("span", { style: "width:100%;text-align:right;font-size:max(calc(15px * var(--ui-scale)), var(--fs-min));color:var(--cream-2);text-shadow:0 1px 6px #000,0 0 2px #000" }, t(st.howKey ?? "puzzle.well.how"));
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
export function reveal(host: HTMLElement, def: RevealPuzzle, deps: PuzzleDeps): Promise<boolean> {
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
    const ok = () => withinTolerance(Number(range.value), def.angleTarget, def.tolerance);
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
