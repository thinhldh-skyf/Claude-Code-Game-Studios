// Rotate: turn pieces a quarter at a time until they make the figure.
import type { RotatePuzzle } from "../types";
import { t } from "../i18n";
import { el, clear } from "../dom";
import { shell, keepFocus, solvedFlash, wrong, type PuzzleDeps } from "./shell";
import { pieceTurnedRight, rotateSolved } from "./check";

// ---- rotate (turn pieces a quarter at a time until they match) ----
const SHAPES: Record<string, string> = {
  // Asymmetric bamboo-frame parts so every rotation looks different.
  head: "M50 12 C70 12 80 28 80 44 C80 60 68 70 56 72 L56 92 L44 92 L44 72 C32 70 22 60 22 44 C22 30 34 12 50 12 Z M50 12 L62 4",
  body: "M30 10 L70 10 L84 88 L16 88 Z M30 10 L50 50 L70 10 M50 50 L50 88",
  arms: "M6 30 L94 30 L94 40 L6 40 Z M6 30 L6 70 M94 40 L80 64",
  legs: "M40 8 L60 8 L60 20 L86 92 L72 92 L50 30 L30 92 L16 92 L40 20 Z",
};
export function rotate(host: HTMLElement, def: RotatePuzzle, deps: PuzzleDeps): Promise<boolean> {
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
        const ok = pieceTurnedRight(def, i, rot[i]);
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
      if (rotateSolved(def, rot)) solvedFlash(s, deps); else wrong(s, deps, def.wrongKey);
    } }, t("puzzle.confirm")), s.footer.firstChild);
  });
}
