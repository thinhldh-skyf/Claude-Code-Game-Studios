// Form: typed answers, each checked on its own or all together.
import type { FormPuzzle } from "../types";
import { t } from "../i18n";
import { el } from "../dom";
import { shell, solvedFlash, wrong, type PuzzleDeps } from "./shell";
import { wrongFields } from "./check";

// ---- form (fill fields) ----
export function form(host: HTMLElement, def: FormPuzzle, deps: PuzzleDeps): Promise<boolean> {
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
    s.footer.insertBefore(
      el("button", { class: "btn", type: "button", onclick: () => {
        // Case-, accent- and punctuation-insensitive; dates take any separator (check.ts).
        const bad = wrongFields(def, Object.fromEntries(def.fields.map((f) => [f.id, inputs[f.id].value])));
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
