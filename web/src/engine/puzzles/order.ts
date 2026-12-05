// Sequence / assemble: pick tiles into numbered slots, or swap tablets in a row.
import type { AssemblePuzzle, SequencePuzzle } from "../types";
import { t } from "../i18n";
import { el, clear } from "../dom";
import { shell, keepFocus, solvedFlash, wrong, tileFace, type PuzzleDeps } from "./shell";
import { judgeOrder, judgeSwap } from "./check";

// ---- sequence / assemble (order items) ----
function orderPuzzle(host: HTMLElement, def: SequencePuzzle | AssemblePuzzle, deps: PuzzleDeps): Promise<boolean> {
  if ("layout" in def && def.layout === "swap") return swapPuzzle(host, def, deps);
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const tiles = "tiles" in def ? def.tiles : def.pieces;
    // Cabinet drawers show only the carved character: the player reads it off the
    // almanac's back cover. The name stays available to screen readers.
    const glyphOnly = "glyphOnly" in def && !!def.glyphOnly;
    const picked: string[] = [];
    const pool = el("div", { style: "display:flex;gap:10px;flex-wrap:wrap;justify-content:center" });
    // One fixed box per answer slot, so the panel never grows as the player picks.
    const slots = el("div", { style: "display:flex;gap:10px;flex-wrap:nowrap;justify-content:center;padding:12px;border:1px dashed rgba(214,178,104,.4)" });
    const render0 = () => {
      clear(pool); clear(slots);
      tiles.forEach((tile) => {
        const used = picked.includes(tile.id);
        pool.append(el("button", { class: "opt", style: `width:auto;${used ? "opacity:.35;pointer-events:none" : ""}`, type: "button",
          "aria-label": glyphOnly ? t(tile.labelKey) : undefined, "aria-disabled": used,
          onclick: () => {
            if (used) return; // a used tile only looks disabled; Enter still reaches it
            if (picked.length < def.solution.length) { picked.push(tile.id); render(); }
            pool.querySelector<HTMLElement>("button:not([aria-disabled='true'])")?.focus({ preventScroll: true });
          } }, tileFace(tile, deps, glyphOnly)));
      });
      for (let idx = 0; idx < def.solution.length; idx++) {
        const id = picked[idx];
        const tile = id ? tiles.find((x) => x.id === id) : undefined;
        slots.append(tile
          ? el("button", { class: "opt on", style: "width:auto;flex:0 1 auto;min-width:0", type: "button",
              "aria-label": `${idx + 1}. ${t(tile.labelKey)}`,
              onclick: () => { picked.splice(idx, 1); render(); } },
              [el("span", { class: "n" }, [el("span", {}, String(idx + 1))]), ...tileFace(tile, deps, glyphOnly)])
          : el("div", { class: "opt", "aria-hidden": "true", style: "width:auto;flex:0 1 auto;justify-content:center;opacity:.45;border-style:dashed;min-width:64px" },
              [el("span", { class: "n" }, [el("span", {}, String(idx + 1))])]));
      }
    };
    const render = keepFocus(render0);
    render();
    s.body.append(slots, el("div", { class: "orn", style: "margin:12px 0" }, [el("i"), el("b"), el("i")]), pool);
    s.footer.insertBefore(
      el("button", { class: "btn", type: "button", onclick: () => {
        // Say what kind of wrong it was, never which tile goes where.
        const v = judgeOrder(def, picked);
        if (v.ok) solvedFlash(s, deps); else wrong(s, deps, v.key);
      } }, t("puzzle.confirm")),
      s.footer.firstChild
    );
  });
}

/** Tablets on an altar: all stand in a row; pick one, then another, and they trade places. */
function swapPuzzle(host: HTMLElement, def: SequencePuzzle, deps: PuzzleDeps): Promise<boolean> {
  return new Promise((resolve) => {
    const s = shell(host, def, deps, resolve);
    const order = def.tiles.map((x) => x.id);
    let sel: number | null = null;
    const row = el("div", { role: "list", style: "display:flex;gap:18px;justify-content:center;align-items:flex-end;padding:6px 0" });
    const render = () => {
      clear(row);
      order.forEach((id, i) => {
        const tile = def.tiles.find((x) => x.id === id)!;
        const img = deps.asset?.(tile.img);
        const on = sel === i;
        row.append(el("div", { role: "listitem", class: "center-col", style: "align-items:center;gap:8px" }, [
          el("button", {
            type: "button", class: "tablet" + (on ? " on" : ""), "aria-pressed": on,
            "aria-label": t("puzzle.swap.tile", { n: i + 1, name: t(tile.labelKey) }),
            onclick: () => {
              if (sel === null) sel = i;
              else if (sel === i) sel = null;
              else { [order[sel], order[i]] = [order[i], order[sel]]; sel = null; deps.sound?.("wood"); }
              render();
              row.querySelectorAll<HTMLElement>(".tablet")[i]?.focus({ preventScroll: true }); // keyboard stays put
            },
          }, [img ? el("img", { src: img, alt: "" }) : el("span"),
              // The name carved down the tablet's face, so no two tablets look alike.
              tile.carveKey ? el("span", { class: "carve", "aria-hidden": "true" }, t(tile.carveKey)) : null]),
          el("b", { class: "sr", style: "font-size:calc(18px * var(--ui-scale));color:var(--ember);white-space:nowrap" }, t(tile.labelKey)),
          el("span", { class: "lbl", style: "font-size:max(calc(11px * var(--ui-scale)), var(--fs-min))" }, t(def.slotLabelKey ?? "puzzle.swap.place", { n: i + 1 })),
        ]));
      });
    };
    render();
    s.body.append(el("p", { class: "bd mut", style: "text-align:center;margin:0 0 10px" }, t("puzzle.swap.how")), row);
    s.footer.insertBefore(el("button", { class: "btn", type: "button", onclick: () => {
      const v = judgeSwap(def, order);
      if (v.ok) solvedFlash(s, deps); else wrong(s, deps, v.key);
    } }, t("puzzle.confirm")), s.footer.firstChild);
  });
}

export const sequence = orderPuzzle as (h: HTMLElement, d: SequencePuzzle, p: PuzzleDeps) => Promise<boolean>;
export const assemble = orderPuzzle as (h: HTMLElement, d: AssemblePuzzle, p: PuzzleDeps) => Promise<boolean>;
