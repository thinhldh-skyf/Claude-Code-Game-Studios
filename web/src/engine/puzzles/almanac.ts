// Almanac: the printed lunar calendar, a lookup tool that is never "solved".
import type { AlmanacPuzzle } from "../types";
import { t } from "../i18n";
import { el, clear } from "../dom";
import { monthGrid, paperCard, yearName, zodiacTable } from "../calendar";
import { shell, keepFocus, setStatus, type PuzzleDeps } from "./shell";

// ---- almanac (a printed lunar calendar: pick year and month, read the small lunar
// day under the date yourself; the back cover has the twelve-animal table) ----
export function almanac(host: HTMLElement, def: AlmanacPuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    // Opens on the month it is "now" in the story (Sept 1998), never on the answer.
    let y = Math.min(def.yearMax, Math.max(def.yearMin, def.startYear ?? def.yearMax));
    let m = def.startMonth ?? 1;
    let side: "front" | "back" = "front";
    const view = el("div", {});
    const flipBtn = el("button", { class: "btn2", type: "button" });
    // One live line that outlives the re-renders (a region rebuilt each time is never read).
    const live = el("p", { class: "vh", "aria-live": "polite" });
    const say = () => setStatus(live, `${yearName(y)} · ${t("almanac.monthSolar", { m })}`, "");
    const stepper = (label: string, value: string, on: (d: number) => void, aria: string) =>
      // The label never shrinks under the ‹ button: when the row is short (a phone, large
      // text) the ‹ value › group wraps under it instead.
      el("div", { class: "alm-step" }, [
        el("span", { class: "lbl" }, label),
        el("div", { class: "alm-ctl" }, [
          el("button", { class: "btn2", type: "button", style: "height:40px;width:44px;padding:0", "aria-label": t("almanac.prev", { what: aria }), onclick: () => on(-1) }, "‹"),
          el("b", { class: "sr", style: "min-width:64px;text-align:center;font-size:calc(24px * var(--ui-scale));color:var(--cream)" }, value),
          el("button", { class: "btn2", type: "button", style: "height:40px;width:44px;padding:0", "aria-label": t("almanac.next", { what: aria }), onclick: () => on(1) }, "›"),
        ]),
      ]);
    const render0 = () => {
      clear(view);
      flipBtn.textContent = t(side === "front" ? "almanac.toBack" : "almanac.toFront");
      if (side === "back") {
        view.append(el("div", { style: "display:flex;justify-content:center" }, [paperCard([
          el("b", { style: "font:700 calc(18px * var(--ui-scale)) var(--serif);letter-spacing:.06em" }, t("cal.zodiac.title")),
          zodiacTable(),
        ], 700)]));
        return;
      }
      const shift = (dm: number) => {
        m += dm;
        if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; }
        y = Math.min(def.yearMax, Math.max(def.yearMin, y));
        deps.sound?.("page"); render(); say();
      };
      view.append(el("div", { style: "display:flex;gap:18px 28px;align-items:flex-start;justify-content:center;flex-wrap:wrap" }, [
        paperCard([
          el("div", { style: "display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:2px 12px" }, [
            el("b", { style: "font:700 calc(18px * var(--ui-scale)) var(--serif);white-space:nowrap" }, t("almanac.head", { name: yearName(y) })),
            el("span", { style: "font:400 max(calc(14px * var(--ui-scale)), var(--fs-min)) var(--sans);color:#5a4630;white-space:nowrap" }, t("almanac.monthSolar", { m })),
          ]),
          monthGrid(y, m),
        ], 500),
        el("div", { class: "center-col alm-side" }, [
          el("span", { class: "lbl" }, t("almanac.pick")),
          stepper(t("almanac.year"), String(y), (d) => { y = Math.min(def.yearMax, Math.max(def.yearMin, y + d)); deps.sound?.("page"); render(); say(); }, t("almanac.year")),
          stepper(t("almanac.month"), String(m), shift, t("almanac.month")),
          el("p", { class: "bd mut", style: "font-size:max(calc(14px * var(--ui-scale)), var(--fs-min))" }, t("almanac.howto")),
        ]),
      ]));
    };
    flipBtn.addEventListener("click", () => { side = side === "front" ? "back" : "front"; deps.sound?.("page"); render(); });
    const render = keepFocus(render0);
    render();
    s.body.append(view, live);
    s.footer.insertBefore(flipBtn, s.footer.firstChild);
  });
}
