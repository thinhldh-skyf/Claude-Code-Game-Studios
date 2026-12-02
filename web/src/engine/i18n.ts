// i18n: string tables live in /content/i18n/<locale>.json as flat key -> string.
// Nothing player-facing is hardcoded; code only ever references keys via t().
import type { Locale } from "./types";

type Table = Record<string, string>;

class I18n {
  private tables: Partial<Record<Locale, Table>> = {};
  private locale: Locale = "vi";
  private fallback: Locale = "vi";
  private listeners = new Set<() => void>();

  async load(locales: Locale[], fallback: Locale): Promise<void> {
    this.fallback = fallback;
    await Promise.all(
      locales.map(async (loc) => {
        const res = await fetch(`/content/i18n/${loc}.json`);
        if (res.ok) this.tables[loc] = (await res.json()) as Table;
      })
    );
  }

  get current(): Locale {
    return this.locale;
  }

  setLocale(loc: Locale): void {
    if (loc === this.locale) return;
    this.locale = loc;
    document.documentElement.lang = loc;
    for (const fn of this.listeners) fn();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Resolve a key. Missing keys fall back across locale, then echo the key. */
  t(key: string | undefined, params?: Record<string, string | number>): string {
    if (!key) return "";
    const table = this.tables[this.locale] ?? {};
    let s = table[key];
    if (s === undefined) s = (this.tables[this.fallback] ?? {})[key];
    if (s === undefined) return key; // visible but non-fatal; flags missing strings
    if (params) {
      s = s.replace(/\{(\w+)\}/g, (_, p) => String(params[p] ?? `{${p}}`));
    }
    return s;
  }
}

export const i18n = new I18n();
export const t = (key: string | undefined, params?: Record<string, string | number>) =>
  i18n.t(key, params);
