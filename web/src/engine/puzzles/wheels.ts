// Wheels: one choice per column, turned on its own wheel (the petition).
import type { WheelsPuzzle } from "../types";
import { t } from "../i18n";
import { el, clear } from "../dom";
import { shell, keepFocus, setStatus, solvedFlash, wrong, type PuzzleDeps } from "./shell";
import { wheelsWrongColumns } from "./check";

// ---- wheels (rotating character wheels, e.g. a petition) ----
export function wheels(host: HTMLElement, def: WheelsPuzzle, deps: PuzzleDeps): Promise<boolean> {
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
                clearTimeout(typedT); typed += k; typedT = window.setTimeout(() => { typed = ""; }, deps.tuning.ui.wheelsTypeaheadMs);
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
    const keys = el("p", { class: "bd mut wheelkeys", style: "margin:4px 0 0;text-align:center;font-size:max(calc(13px * var(--ui-scale)), var(--fs-min))" }, t("puzzle.wheels.keys"));
    s.body.append(row, keys, live);
    s.footer.insertBefore(el("button", { class: "btn", type: "button", onclick: () => {
      const badCols = wheelsWrongColumns(def, idx);
      if (!badCols.length) { solvedFlash(s, deps); return; }
      // Nearly right: say where the ink ran. Mostly wrong: say only that (check.ts).
      wrong(s, deps, def.wrongKey, badCols.length <= deps.tuning.ui.wheelsNameUpTo
        ? t("puzzle.wheels.wrongcol", { col: t(def.columns[badCols[0]].labelKey) })
        : t("puzzle.wheels.wrongmany"));
    } }, t(def.submitKey ?? "puzzle.confirm")), s.footer.firstChild);
  });
}
