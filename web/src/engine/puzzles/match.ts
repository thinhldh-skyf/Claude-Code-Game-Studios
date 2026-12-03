// Match: pair each left item with a right one (rows, or slots with a shared pool).
import type { MatchPuzzle } from "../types";
import { t } from "../i18n";
import { el, clear } from "../dom";
import { shell, keepFocus, solvedFlash, wrong, type PuzzleDeps } from "./shell";
import { matchSolved } from "./check";

// ---- match (left -> right) ----
export function match(host: HTMLElement, def: MatchPuzzle, deps: PuzzleDeps): Promise<boolean> {
  if (def.layout === "slots") return matchSlots(host, def, deps);
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const assign: Record<string, string> = {};
    const grid = el("div", { style: "display:flex;flex-direction:column;gap:10px" });
    const render0 = () => {
      clear(grid);
      def.left.forEach((l) => {
        const row = el("div", { style: "display:flex;align-items:center;gap:14px" }, [
          el("div", { class: "bd", style: "width:220px;display:flex;align-items:center;gap:10px" }, [
            l.glyph ? el("span", { class: "pz-glyph", "aria-hidden": "true" }, l.glyph) : null,
            t(l.labelKey),
          ]),
          el("span", { style: "color:var(--gold)" }, "→"),
        ]);
        const choices = el("div", { role: "group", "aria-label": t(l.labelKey), style: "display:flex;gap:8px;flex-wrap:wrap" });
        def.right.forEach((r) => {
          const on = assign[l.id] === r.id;
          choices.append(el("button", {
            class: "opt" + (on ? " on" : ""), style: "width:auto;padding:6px 14px", type: "button",
            "aria-pressed": on, "aria-label": `${t(l.labelKey)}: ${t(r.labelKey)}`,
            onclick: () => { assign[l.id] = r.id; render(); },
          }, [
            r.swatch ? el("span", { style: `width:16px;height:16px;border-radius:50%;background:${r.swatch};border:1px solid rgba(255,255,255,.4)` }) : null,
            t(r.labelKey),
          ]));
        });
        row.append(choices);
        grid.append(row);
      });
    };
    const render = keepFocus(render0);
    render();
    s.body.append(grid);
    s.footer.insertBefore(
      el("button", { class: "btn", type: "button", onclick: () => {
        if (matchSolved(def, assign)) solvedFlash(s, deps); else wrong(s, deps, def.wrongKey);
      } }, t("puzzle.confirm")),
      s.footer.firstChild
    );
  });
}

/** The circled characters of a scroll as a row of slots: pick one, then a meaning from
 *  the pool. Picking a meaning moves on to the next empty slot. */
function matchSlots(host: HTMLElement, def: MatchPuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const assign: Record<string, string> = {};
    let sel = def.left[0].id;
    const slots = el("div", { class: "mslots", role: "group", "aria-label": t(def.titleKey) });
    const pool = el("div", { class: "mpool", role: "group", "aria-label": t("puzzle.match.pool") });
    const render0 = () => {
      clear(slots); clear(pool);
      def.left.forEach((l) => {
        const r = def.right.find((x) => x.id === assign[l.id]);
        const on = sel === l.id;
        slots.append(el("button", { type: "button", class: "mslot" + (on ? " on" : "") + (r ? " filled" : ""), "aria-pressed": on,
          "aria-label": `${t(l.labelKey)}: ${r ? t(r.labelKey) : t("puzzle.match.empty")}`,
          onclick: () => { sel = l.id; render(); } }, [
          l.glyph ? el("span", { class: "pz-glyph", "aria-hidden": "true" }, l.glyph) : null,
          el("span", { class: "mslot-val", "aria-hidden": "true" }, r ? t(r.labelKey) : "…"),
        ]));
      });
      def.right.forEach((r) => {
        pool.append(el("button", { type: "button", class: "opt", style: "width:auto;padding:6px 14px",
          "aria-label": t("puzzle.match.put", { what: t(r.labelKey), where: t(def.left.find((l) => l.id === sel)!.labelKey) }),
          onclick: () => {
            assign[sel] = r.id;
            const next = def.left.find((l) => !assign[l.id]);
            if (next) sel = next.id;
            render();
          } }, t(r.labelKey)));
      });
    };
    const render = keepFocus(render0);
    render();
    s.body.append(slots, el("p", { class: "bd mut", style: "text-align:center;margin:10px 0 6px" }, t("puzzle.match.how")), pool);
    s.footer.insertBefore(el("button", { class: "btn", type: "button", onclick: () => {
      if (matchSolved(def, assign)) solvedFlash(s, deps); else wrong(s, deps, def.wrongKey);
    } }, t("puzzle.confirm")), s.footer.firstChild);
  });
}
