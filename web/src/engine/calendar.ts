// Printed-calendar views shared by the almanac tool, the wall calendar close-up and
// the journal: a solar month grid with the lunar day under each date, and the
// twelve-animal table on the almanac's back cover. They show data only — the player
// reads off the answer; nothing is highlighted for them.
import { t } from "./i18n";
import { el } from "./dom";
import { branchOfYear, daysInMonth, solarToLunar, stemOfYear } from "./lunar";

/** Chinese character of each earthly branch, Tý first (as carved on the cabinet). */
export const BRANCH_GLYPH = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];

export interface MonthGridOpts {
  crossUntil?: number; // strike days 1..n (grandma crossing days off)
  circle?: number[]; // ring days in red ink
  compact?: boolean;
}

/** Monday-first grid of one solar month; each cell has the solar day large and the
 *  lunar day small. The first day of a lunar month reads "1/7" in red. */
export function monthGrid(year: number, month: number, opts: MonthGridOpts = {}): HTMLElement {
  const cell = opts.compact ? 46 : 58; // at text size 1; cells grow with --ui-scale
  const grid = el("div", {
    class: "calgrid", role: "table",
    "aria-label": t("cal.grid.aria", { m: month, y: year }),
    // Cells share the card's width (never wider than the fixed size): at a large text
    // size or on a phone the week still fits the paper, Sunday included.
    style: `display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:3px;width:100%;max-width:calc(${cell * 7 + 18}px * min(var(--ui-scale), 1.35))`,
  });
  // Rows are display:contents wrappers so screen readers get a real table while the
  // CSS grid still lays out the cells.
  let row: HTMLElement | null = null;
  let inRow = 0;
  const put = (node: HTMLElement): void => {
    if (!row || inRow === 7) { row = el("div", { role: "row", style: "display:contents" }); grid.append(row); inRow = 0; }
    row.append(node); inRow++;
  };
  for (let i = 0; i < 7; i++) {
    put(el("span", { role: "columnheader", style: `text-align:center;font:600 max(calc(12px * var(--ui-scale)), var(--fs-min)) var(--sans);letter-spacing:.08em;color:${i === 6 ? "#a8321f" : "#5a4630"}` }, t(`cal.dow.${i}`)));
  }
  const first = new Date(year, month - 1, 1).getDay(); // 0 = Sunday
  const lead = (first + 6) % 7;
  for (let i = 0; i < lead; i++) put(el("span", { role: "cell" }));
  const n = daysInMonth(month, year);
  const circled = new Set(opts.circle ?? []);
  for (let d = 1; d <= n; d++) {
    const L = solarToLunar(d, month, year);
    const newMonth = L.day === 1;
    const sunday = (lead + d - 1) % 7 === 6;
    const crossed = opts.crossUntil !== undefined && d <= opts.crossUntil;
    const lunar = newMonth ? `${L.day}/${L.month}${L.leap ? "*" : ""}` : String(L.day);
    put(el("div", {
      role: "cell", class: opts.compact ? undefined : "cal-c",
      "aria-label": t("cal.cell.aria", { d, ld: L.day, lm: L.month }) + (crossed ? t("cal.cell.crossed") : "") + (circled.has(d) ? t("cal.cell.circled") : ""),
      style: `position:relative;height:calc(${cell - 4}px * min(var(--ui-scale), 1.1));display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;` +
        `background:rgba(255,250,235,.35);border:1px solid rgba(90,60,30,.18)`,
    }, [
      el("b", { "aria-hidden": "true", style: `font:600 calc(${opts.compact ? 17 : 21}px * min(var(--ui-scale), 1.35))/1 var(--serif);color:${sunday ? "#a8321f" : "#2a1d10"}` }, String(d)),
      el("span", { "aria-hidden": "true", style: `font:${newMonth ? 700 : 400} max(calc(${opts.compact ? 11 : 12}px * min(var(--ui-scale), 1.35)), var(--fs-min))/1 var(--sans);color:${newMonth ? "#b0261a" : "#6a5640"}` }, lunar),
      crossed ? el("span", { "aria-hidden": "true", style: "position:absolute;inset:6px;background:linear-gradient(135deg,transparent 46%,rgba(40,30,80,.75) 48%,rgba(40,30,80,.75) 52%,transparent 54%)" }) : null,
      circled.has(d) ? el("span", { "aria-hidden": "true", style: "position:absolute;inset:1px;border:2px solid #b0261a;border-radius:50%;transform:rotate(-8deg)" }) : null,
    ]));
  }
  return grid;
}

/** "Năm Ất Sửu 1985" for the header of a month page. */
export function yearName(year: number): string {
  return t("cal.yearName", { can: t(`cal.can.${stemOfYear(year)}`), chi: t(`cal.chi.${branchOfYear(year)}`), y: year });
}

/** The almanac's back cover: each animal with its character and the years it rules
 *  between `from` and `to`. */
export function zodiacTable(from = 1912, to = 1990): HTMLElement {
  const wrap = el("div", {
    role: "table", "aria-label": t("cal.zodiac.title"),
    style: "display:grid;grid-template-columns:44px 64px 64px 1fr;gap:4px 12px;align-items:center;color:#2a1d10",
  });
  for (let b = 0; b < 12; b++) {
    const years: number[] = [];
    for (let y = from; y <= to; y++) if (branchOfYear(y) === b) years.push(y);
    wrap.append(el("div", { role: "row", style: "display:contents" }, [
      el("span", { role: "cell", style: "font:700 calc(26px * var(--ui-scale))/1.1 'Noto Serif TC', serif;color:#8f2318;text-align:center" }, BRANCH_GLYPH[b]),
      el("b", { role: "cell", style: "font:600 calc(18px * var(--ui-scale)) var(--serif)" }, t(`cal.chi.${b}`)),
      el("span", { role: "cell", style: "font:400 max(calc(15px * var(--ui-scale)), var(--fs-min)) var(--sans);color:#5a4630" }, t(`cal.animal.${b}`)),
      el("span", { role: "cell", style: "font:400 max(calc(14px * var(--ui-scale)), var(--fs-min)) var(--sans);color:#3a2a18;letter-spacing:.02em" }, years.join(" · ")),
    ]));
  }
  return wrap;
}

/** Paper card that the grid/table sits on. */
export function paperCard(children: (HTMLElement | null)[], width = 560): HTMLElement {
  return el("div", {
    class: "papercard",
    style: `width:${width}px;max-width:100%;box-sizing:border-box;padding:22px 26px;background:linear-gradient(180deg,#efe3c6,#ddcba4);` +
      "box-shadow:0 34px 70px rgba(0,0,0,.75),0 0 0 1px rgba(214,178,104,.35);display:flex;flex-direction:column;gap:12px;color:#2a1d10",
  }, children);
}
