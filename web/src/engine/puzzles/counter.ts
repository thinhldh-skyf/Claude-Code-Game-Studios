// Counter: wind a tape to a position and press play.
import type { CounterPuzzle } from "../types";
import { t } from "../i18n";
import { el, clear } from "../dom";
import { shell, setStatus, solvedFlash, type PuzzleDeps } from "./shell";
import { counterAt } from "./check";

// ---- counter (tape counter: wind to a position, press play) ----
export function counter(host: HTMLElement, def: CounterPuzzle, deps: PuzzleDeps): Promise<boolean> {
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
      if (counterAt(def, pos)) { solvedFlash(s, deps); return; }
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
