// Incense: the right bowl and number of sticks.
import type { IncensePuzzle } from "../types";
import { t } from "../i18n";
import { el, clear } from "../dom";
import { shell, keepFocus, setStatus, solvedFlash, wrong, type PuzzleDeps } from "./shell";
import { incenseSolved } from "./check";

// ---- incense (choose a bowl and a number of sticks) ----
export function incense(host: HTMLElement, def: IncensePuzzle, deps: PuzzleDeps): Promise<boolean> {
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
