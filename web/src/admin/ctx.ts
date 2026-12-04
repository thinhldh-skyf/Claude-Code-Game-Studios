// What every admin page is handed when it renders.
import type { RangeQuery } from "./api";
import type { Me } from "./types";

export interface ChapterInfo {
  id: string;
  order: number;
  title: string;
  playable: boolean;
}

export interface Ctx {
  me: Me;
  isAdmin: boolean;
  /** dashboard.* settings from config/game.yaml (with overrides), by short key. */
  dash: Record<string, number>;
  /** Path segments after the page id: #/players/<id> → ["<id>"]. */
  sub: string[];
  params: URLSearchParams;
  /** The date range the page reports on (dates inclusive, in tz). */
  range: Required<RangeQuery>;
  tz: string;
  chapters: ChapterInfo[];
  chapterTitle(id: string): string;
  /** The page's body; the header and range bar sit above it. */
  root: HTMLElement;
  /** Extra controls for the page header (right side). */
  actions: HTMLElement;
  go(path: string, params?: Record<string, string>): void;
  /** Changes query parameters of the current page and re-renders it. */
  setParams(p: Record<string, string | null>): void;
  /** Runs when the page is left or re-rendered (close streams, destroy charts). */
  onCleanup(fn: () => void): void;
}

/** A page: its nav entry and how it renders. */
export interface PageDef {
  id: string;
  label: string;
  icon: string;
  group: "Reports" | "Players" | "System";
  adminOnly?: boolean;
  /** Shows the date-range bar. */
  ranged?: boolean;
  render(ctx: Ctx): Promise<void> | void;
}
