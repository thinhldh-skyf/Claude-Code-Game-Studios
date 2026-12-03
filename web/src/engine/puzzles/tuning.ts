// Tuning: a slider brought within tolerance of its target.
import type { TuningPuzzle } from "../types";
import { t } from "../i18n";
import { el } from "../dom";
import { shell, solvedFlash, type PuzzleDeps } from "./shell";
import { withinTolerance } from "./check";

// ---- tuning (slider to target) ----
export function tuning(host: HTMLElement, def: TuningPuzzle, deps: PuzzleDeps): Promise<boolean> {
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
      const tuned = withinTolerance(v, def.target, def.tolerance);
      readout.textContent = tuned ? t("puzzle.tuning.clear") : t("puzzle.tuning.static");
      if (tuned) { range.disabled = true; solvedFlash(s, deps); }
    };
    range.addEventListener("input", update);
    s.body.append(
      def.dialLabelKey ? el("p", { class: "bd mut", style: "text-align:center" }, t(def.dialLabelKey)) : el("div"),
      readout, el("div", { style: "height:10px" }), range, el("div", { style: "height:8px" }), clarity
    );
  });
}
