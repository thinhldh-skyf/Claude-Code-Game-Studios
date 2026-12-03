// Choose: one right option among several.
import type { ChoosePuzzle } from "../types";
import { t } from "../i18n";
import { el } from "../dom";
import { shell, solvedFlash, wrong, type PuzzleDeps } from "./shell";
import { judgeChoice } from "./check";

// ---- choose ----
export function choose(host: HTMLElement, def: ChoosePuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const opts = el("div", { style: "display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px" });
    def.options.forEach((o) => {
      opts.append(el("button", { class: "opt", type: "button", style: "justify-content:center", onclick: () => {
        const v = judgeChoice(def, o.id);
        if (v.ok) solvedFlash(s, deps); else wrong(s, deps, v.key);
      } }, t(o.labelKey)));
    });
    s.body.append(opts);
  });
}
