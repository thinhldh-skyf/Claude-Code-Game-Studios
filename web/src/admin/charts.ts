// Chart cards on Chart.js. Each card has a title, the chart, and a "Table" switch that
// shows the same numbers as a table (screen readers, exact values, and the light
// theme's paler series colours, which sit under 3:1 on the paper background).
// Colours come from CSS variables (--series-1…4, --critical, --grid, --text-2), so
// a theme change redraws every chart in the new palette.
import {
  BarController, BarElement, CategoryScale, Chart, Filler, Legend, LinearScale, LineController, LineElement,
  PointElement, Tooltip, type ChartConfiguration, type ChartDataset,
} from "chart.js";
import { h, icon, table, type Col } from "./dom";

Chart.register(LineController, BarController, LineElement, BarElement, PointElement, CategoryScale, LinearScale, Tooltip, Legend, Filler);

export interface SeriesDef {
  label: string;
  data: number[];
  /** Categorical slot 1–4, or "critical" for errors. Follows the entity, never its rank. */
  color: 1 | 2 | 3 | 4 | "critical";
}

export interface ChartCardOpts {
  title: string;
  sub?: string;
  kind: "line" | "bar";
  labels: string[];
  series: SeriesDef[];
  horizontal?: boolean;
  stacked?: boolean;
  /** Formats values on the axis, in tooltips and in the table. */
  fmt?: (v: number) => string;
  /** Header of the label column in the table view. */
  labelHead?: string;
  height?: number;
  /** Extra controls in the card header. */
  actions?: HTMLElement[];
}

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";
}

function color(c: SeriesDef["color"]): string {
  return cssVar(c === "critical" ? "--critical" : `--series-${c}`);
}

/** Live charts on the page, redrawn when the theme changes. */
const live = new Set<{ chart: Chart; build: () => ChartConfiguration }>();

window.addEventListener("hn-admin-theme", () => {
  for (const c of live) {
    const cfg = c.build();
    c.chart.options = cfg.options!;
    c.chart.data.datasets.forEach((ds, i) => Object.assign(ds, cfg.data.datasets[i]));
    c.chart.update("none");
  }
});

function config(o: ChartCardOpts): ChartConfiguration {
  const fmt = o.fmt ?? ((v: number) => v.toLocaleString("en-US"));
  const surface = cssVar("--surface");
  const datasets: ChartDataset[] = o.series.map((s) => {
    const c = color(s.color);
    if (o.kind === "line") {
      return {
        type: "line",
        label: s.label,
        data: s.data,
        borderColor: c,
        backgroundColor: c,
        borderWidth: 2,
        pointRadius: s.data.length <= 2 ? 4 : 0,
        pointHoverRadius: 5,
        pointHoverBorderWidth: 2,
        pointHoverBorderColor: surface,
        tension: 0.3,
        cubicInterpolationMode: "monotone", // smooth, but never past a real value (counts can't dip below 0)
      } as ChartDataset<"line">;
    }
    return {
      type: "bar",
      label: s.label,
      data: s.data,
      backgroundColor: c,
      borderColor: surface, // a 2 px surface gap between neighbouring fills
      borderWidth: o.stacked ? { top: 2, bottom: 0, left: 0, right: 0 } : 0,
      borderRadius: 4,
      borderSkipped: "start",
      maxBarThickness: 28,
      categoryPercentage: 0.8,
      barPercentage: 0.85,
    } as ChartDataset<"bar">;
  });
  const grid = cssVar("--grid");
  const text2 = cssVar("--text-2");
  const valueAxis = {
    beginAtZero: true,
    stacked: o.stacked,
    grid: { color: grid, drawTicks: false },
    border: { display: false },
    ticks: { color: text2, padding: 6, precision: 0, callback: (v: number | string) => fmt(Number(v)), maxTicksLimit: 6 },
  };
  const labelAxis = {
    stacked: o.stacked,
    grid: { display: false },
    border: { color: grid },
    ticks: { color: text2, autoSkip: true, maxRotation: 0, autoSkipPadding: 12 },
  };
  return {
    type: o.kind,
    data: { labels: o.labels, datasets },
    options: {
      indexAxis: o.horizontal ? "y" : "x",
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: "index", intersect: false, axis: o.horizontal ? "y" : "x" },
      scales: o.horizontal ? { x: valueAxis, y: labelAxis } : { x: labelAxis, y: valueAxis },
      plugins: {
        legend: {
          display: o.series.length > 1,
          position: "top",
          align: "start",
          labels: { color: cssVar("--text"), usePointStyle: true, pointStyle: "rectRounded", boxWidth: 10, boxHeight: 10, padding: 14 },
        },
        tooltip: {
          backgroundColor: cssVar("--tooltip-bg"),
          titleColor: cssVar("--tooltip-text"),
          bodyColor: cssVar("--tooltip-text"),
          borderColor: grid,
          borderWidth: 1,
          padding: 10,
          boxPadding: 4,
          usePointStyle: true,
          callbacks: { label: (ctx) => ` ${ctx.dataset.label}: ${fmt(Number(ctx.parsed[o.horizontal ? "x" : "y"]))}` },
        },
      },
    },
  } as ChartConfiguration;
}

export interface ChartCard {
  el: HTMLElement;
  chart: Chart;
  /** Replaces the data in place (the realtime chart). */
  update(labels: string[], series: number[][]): void;
  destroy(): void;
}

/** A chart in a card with a table view. Call destroy() when the page goes away. */
export function chartCard(o: ChartCardOpts): ChartCard {
  const fmt = o.fmt ?? ((v: number) => v.toLocaleString("en-US"));
  const canvas = h("canvas", { role: "img", "aria-label": `${o.title}. Use the Table button for the numbers.` });
  const plot = h("div", { class: "plot", style: `height:${o.height ?? 260}px` }, canvas);
  const tableBox = h("div", { class: "chart-table", hidden: true });
  const toggle = h("button", { type: "button", class: "btn sm ghost", "aria-pressed": "false" }, icon("table"), "Table");

  let labels = o.labels;
  let data = o.series.map((s) => s.data);
  const renderTable = () => {
    type Row = { i: number };
    const cols: Col<Row>[] = [
      { key: "label", label: o.labelHead ?? "", cell: (r) => labels[r.i] },
      ...o.series.map((s, si) => ({ key: `s${si}`, label: s.label, num: true, cell: (r: Row) => fmt(data[si][r.i] ?? 0) })),
    ];
    tableBox.replaceChildren(table(cols, labels.map((_, i) => ({ i })), { caption: o.title }));
  };
  toggle.addEventListener("click", () => {
    const on = toggle.getAttribute("aria-pressed") !== "true";
    toggle.setAttribute("aria-pressed", String(on));
    tableBox.hidden = !on;
    plot.hidden = on;
    if (on) renderTable();
  });

  const el = h("section", { class: "card chart-card" },
    h("header", { class: "card-head" },
      h("div", null, h("h3", null, o.title), o.sub ? h("p", { class: "muted small" }, o.sub) : null),
      h("div", { class: "card-actions" }, ...(o.actions ?? []), toggle),
    ),
    plot,
    tableBox,
  );
  const build = () => config({ ...o, labels, series: o.series.map((s, i) => ({ ...s, data: data[i] })) });
  const chart = new Chart(canvas, build());
  const entry = { chart, build };
  live.add(entry);
  return {
    el,
    chart,
    update(newLabels, series) {
      labels = newLabels;
      data = series;
      chart.data.labels = newLabels;
      chart.data.datasets.forEach((ds, i) => (ds.data = series[i]));
      chart.update("none");
      if (!tableBox.hidden) renderTable();
    },
    destroy() {
      live.delete(entry);
      chart.destroy();
    },
  };
}

/** Share-of-total bars in plain HTML (devices, languages): label, bar, count and %. */
export function shareBars(title: string, counts: Record<string, number>, names: Record<string, string> = {}): HTMLElement {
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, [, n]) => s + n, 0);
  const list = h("ul", { class: "share" });
  for (const [k, n] of entries) {
    const pct = total ? (n / total) * 100 : 0;
    list.appendChild(h("li", null,
      h("span", { class: "share-label" }, names[k] ?? (k || "unknown")),
      h("span", { class: "share-track", "aria-hidden": "true" }, h("span", { class: "share-fill", style: `width:${pct.toFixed(1)}%` })),
      h("span", { class: "share-val" }, `${n.toLocaleString("en-US")} · ${Math.round(pct)}%`),
    ));
  }
  if (!entries.length) list.appendChild(h("li", { class: "muted" }, "No sessions in this range."));
  return h("section", { class: "card" }, h("header", { class: "card-head" }, h("h3", null, title)), list);
}
