// Code lock: digit wheels in a panel, or the padlock drawn full-stage.
import type { CodeLockPuzzle } from "../types";
import { t } from "../i18n";
import { el, clear } from "../dom";
import { hintPill, shell, keepFocus, motionOK, isTop, setStatus, withNote, solvedFlash, wrong, type PuzzleDeps } from "./shell";
import { codeOpens } from "./check";

// ---- codelock ----
export function codelock(host: HTMLElement, def: CodeLockPuzzle, deps: PuzzleDeps): Promise<boolean> {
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
        if (codeOpens(def, digits)) solvedFlash(s, deps);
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
      if (codeOpens(def, digits)) {
        solved = true;
        setStatus(feedback, t("puzzle.solved"), "var(--gold-bright)");
        deps.sound?.("chime");
        setTimeout(() => close(true), deps.tuning.ui.puzzleCloseMs);
      } else {
        setStatus(feedback, withNote(t(def.wrongKey ?? "puzzle.wrong"), deps), "var(--danger)");
        deps.onWrong?.(); deps.sound?.("thud");
        if (motionOK()) wheelEls.forEach((w) => w.animate([{ translate: "0 0" }, { translate: "-5px 0" }, { translate: "5px 0" }, { translate: "0 0" }], { duration: 240 }));
      }
    } }, t("puzzle.try"));
    scrim.append(
      el("div", { class: "lockfoot" }, [
        tryBtn, feedback,
        el("span", { style: "font-size:max(calc(13px * var(--ui-scale)), var(--fs-min));color:var(--muted);text-shadow:0 1px 6px #000" }, t("puzzle.lock.how")),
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
        el("p", { class: "bd", style: "font-size:max(calc(15px * var(--ui-scale)), var(--fs-min))" }, t(st.noteKey)),
        st.warnKey ? el("span", { style: "font-size:max(calc(14px * var(--ui-scale)), var(--fs-min));color:var(--danger)" }, t(st.warnKey)) : null,
      ]) : el("span"),
      deps.openAlmanac ? el("button", { class: "btn2", type: "button", style: "position:absolute;right:40px;bottom:30px", onclick: () => deps.openAlmanac!() }, t("puzzle.lock.almanac")) : el("span"),
    );
    host.append(scrim);
    (wheelEls[0] as HTMLElement).focus({ preventScroll: true });
  });
}
