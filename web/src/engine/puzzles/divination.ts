// Divination: build a prayer, then cast two coins until Thánh comes up enough times.
import type { DivinationPuzzle } from "../types";
import { t } from "../i18n";
import { el, clear } from "../dom";
import { shell, keepFocus, setStatus, solvedFlash, wrong, type PuzzleDeps } from "./shell";
import { addCast, castFor, divinationMissing, type Cast } from "./check";

// ---- divination (pray, then cast two coins) ----
export function divination(host: HTMLElement, def: DivinationPuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const pick: Record<string, string> = {};
    let log: Cast[] = [];
    const rows = el("div", { class: "div-rows" });
    const casts = el("ol", { class: "div-log", "aria-label": t("puzzle.div.log") });
    const render0 = () => {
      clear(rows);
      def.rows.forEach((r) => {
        const group = el("div", { role: "group", "aria-label": t(r.labelKey), class: "div-opts" });
        r.options.forEach((o) => {
          const on = pick[r.id] === o.id;
          group.append(el("button", { class: "opt" + (on ? " on" : ""), type: "button", "aria-pressed": on,
            onclick: () => { pick[r.id] = o.id; render(); } }, t(o.labelKey)));
        });
        rows.append(el("div", { class: "div-row" }, [el("span", { class: "lbl" }, t(r.labelKey)), group]));
      });
      clear(casts);
      for (let i = 0; i < def.casts; i++) {
        const c = log[i];
        casts.append(el("li", { class: "div-cast" + (c ? ` ${c}` : "") }, [
          el("span", { class: "lbl" }, t(def.castLabelKey, { n: i + 1 })),
          el("span", { class: "coins", "aria-hidden": "true" }, c === "thanh" ? "◐ ◑" : c === "am" ? "● ●" : c === "tieu" ? "○ ○" : "· ·"),
          el("b", {}, t(c ? `puzzle.div.${c}` : "puzzle.div.none")),
        ]));
      }
    };
    const render = keepFocus(render0);
    render();
    const img = deps.asset?.(def.img);
    s.body.append(el("div", { class: "div-wrap" }, [
      img ? el("img", { class: "div-tray", src: img, alt: "" }) : null,
      el("div", { class: "div-side" }, [rows, casts]),
    ]));
    s.footer.insertBefore(el("button", { class: "btn", type: "button", onclick: () => {
      if (divinationMissing(def, pick)) { setStatus(s.feedback, t(def.pickKey ?? "puzzle.div.pick"), "var(--muted)"); return; }
      const res = castFor(def, pick);
      const next = addCast(def, log, res); // a refusal or a laugh starts the casting over
      log = next.log;
      deps.sound?.("coin");
      render();
      // On a short screen the log sits below the fold: bring the cast just made into view.
      casts.children[log.length - 1]?.scrollIntoView({ block: "nearest" });
      if (res === "thanh") {
        if (next.solved) { solvedFlash(s, deps); return; }
        setStatus(s.feedback, t(def.thanhKey, { n: log.length, of: def.casts }), "var(--gold-bright)");
      } else wrong(s, deps, res === "am" ? def.amKey : def.tieuKey);
    } }, t("puzzle.div.cast")), s.footer.firstChild);
  });
}
