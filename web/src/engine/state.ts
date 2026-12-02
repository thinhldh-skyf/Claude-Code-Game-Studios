// Runtime game state + persistence. State is plain JSON so it serializes directly
// to Postgres (via the API) or localStorage (fallback).
import type { JsonValue, Locale } from "./types";
import { api } from "./api";

export interface Settings {
  locale: Locale;
  textScale: number; // 0.85 .. 1.4
  reduceMotion: boolean;
  reduceScare: boolean; // softens the two jump scares and the timed lamp-out
  highContrast: boolean;
  colorblind: "none" | "protan" | "deutan" | "tritan";
  volMaster: number; // 0..1
  volMusic: number;
  volSfx: number;
  volVoice: number;
  autosave: boolean;
}

export const defaultSettings: Settings = {
  locale: "vi",
  textScale: 1,
  reduceMotion: false,
  reduceScare: false,
  highContrast: false,
  colorblind: "none",
  volMaster: 0.8,
  volMusic: 0.7,
  volSfx: 0.9,
  volVoice: 1,
  autosave: true,
};

export interface SaveState {
  chapter: string;
  scene: string;
  flags: Record<string, JsonValue>;
  inventory: Record<string, number>;
  seen: string[];
  solved: string[];
  playtimeMs: number;
  savedAt: string;
}

const LS = {
  settings: "hn.settings",
  save: (slot: number) => `hn.save.${slot}`,
  saveList: "hn.saves",
  collection: "hn.collection",
  endings: "hn.endings",
};

function readLS<T>(key: string, def: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : def;
  } catch {
    return def;
  }
}
function writeLS(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    /* ignore quota/private-mode */
  }
}

// Live, mutable playthrough state.
export class GameState {
  chapter = "";
  scene = "";
  flags: Record<string, JsonValue> = {};
  inventory = new Map<string, number>(); // item id -> quantity (stackable)
  seen = new Set<string>();
  solved = new Set<string>();
  playtimeMs = 0;
  incense = 3; // hint currency; seeded from config at new game
  incenseCap = Infinity; // game.json hint.cap, set at boot (not saved)
  incenseStart = 3; // game.json hint.incenseStart, set at boot: a save without a count gets it
  held: string | null = null; // item in hand (not saved: a load starts empty-handed)
  env: Record<string, JsonValue> = {}; // runtime switches mirrored from settings

  reset(): void {
    this.chapter = "";
    this.scene = "";
    this.flags = {};
    this.inventory.clear();
    this.seen.clear();
    this.solved.clear();
    this.playtimeMs = 0;
    this.held = null;
  }

  getFlag(name: string): JsonValue {
    return this.flags[name] ?? null;
  }
  setFlag(name: string, value: JsonValue = true): void {
    this.flags[name] = value;
  }
  incFlag(name: string, by = 1): void {
    const cur = typeof this.flags[name] === "number" ? (this.flags[name] as number) : 0;
    this.flags[name] = cur + by;
  }

  toSave(): SaveState {
    return {
      chapter: this.chapter,
      scene: this.scene,
      flags: { ...this.flags, __incense: this.incense },
      inventory: Object.fromEntries(this.inventory),
      seen: [...this.seen],
      solved: [...this.solved],
      playtimeMs: this.playtimeMs,
      savedAt: new Date().toISOString(),
    };
  }

  load(s: SaveState): void {
    this.chapter = s.chapter;
    this.scene = s.scene;
    this.flags = { ...s.flags };
    this.incense = typeof s.flags.__incense === "number" ? (s.flags.__incense as number) : this.incenseStart;
    delete this.flags.__incense;
    // Back-compat: older saves stored inventory as a string[] (count 1 each).
    const inv = s.inventory as unknown;
    this.inventory = Array.isArray(inv)
      ? new Map((inv as string[]).map((id) => [id, 1]))
      : new Map(Object.entries((inv as Record<string, number>) ?? {}));
    this.seen = new Set(s.seen ?? []);
    this.solved = new Set(s.solved ?? []);
    this.playtimeMs = s.playtimeMs ?? 0;
    this.held = null;
  }
}

// Settings persistence (API + localStorage).
export class SettingsManager {
  value: Settings = { ...defaultSettings };

  async load(): Promise<void> {
    const local = readLS<Partial<Settings>>(LS.settings, {});
    // Until the player chooses, follow the system's "reduce motion" preference.
    const osReduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    this.value = { ...defaultSettings, reduceMotion: osReduce, ...local };
    const remote = (await api.getSettings()) as Partial<Settings> | null;
    if (remote && Object.keys(remote).length) this.value = { ...this.value, ...remote };
  }

  async save(): Promise<void> {
    writeLS(LS.settings, this.value);
    await api.putSettings(this.value);
  }

  apply(): void {
    const root = document.documentElement.style;
    root.setProperty("--ui-scale", String(this.value.textScale));
    root.setProperty("--ui-scale-user", String(this.value.textScale)); // #stage.small raises it to a floor
    root.setProperty("--motion", this.value.reduceMotion ? "0" : "1");
    document.documentElement.dataset.motion = this.value.reduceMotion ? "0" : "1";
    document.documentElement.dataset.contrast = this.value.highContrast ? "high" : "normal";
    document.documentElement.dataset.cb = this.value.colorblind;
  }
}

// Save/load across up to N slots. Slot 0 is reserved for autosave.
export class SaveManager {
  constructor(private slots = 6) {}

  async write(slot: number, state: SaveState, label: string): Promise<void> {
    writeLS(LS.save(slot), state);
    const list = readLS<Record<number, { label: string; chapter: string; savedAt: string }>>(LS.saveList, {});
    list[slot] = { label, chapter: state.chapter, savedAt: state.savedAt };
    writeLS(LS.saveList, list);
    await api.putSave(slot, state, label, state.chapter);
  }

  async read(slot: number): Promise<SaveState | null> {
    const remote = (await api.getSave(slot)) as SaveState | null;
    if (remote && remote.chapter !== undefined) return remote;
    return readLS<SaveState | null>(LS.save(slot), null);
  }

  async list(): Promise<{ slot: number; label: string; chapter: string; savedAt: string }[]> {
    const remote = await api.listSaves();
    const out: { slot: number; label: string; chapter: string; savedAt: string }[] = [];
    const local = readLS<Record<number, { label: string; chapter: string; savedAt: string }>>(LS.saveList, {});
    for (let i = 0; i < this.slots; i++) {
      const r = remote?.find((x) => x.slot === i);
      if (r) out.push({ slot: i, label: r.label || `Slot ${i}`, chapter: r.chapter, savedAt: r.updatedAt });
      else if (local[i]) out.push({ slot: i, label: local[i].label, chapter: local[i].chapter, savedAt: local[i].savedAt });
      else out.push({ slot: i, label: "", chapter: "", savedAt: "" });
    }
    return out;
  }

  async remove(slot: number): Promise<void> {
    try {
      localStorage.removeItem(LS.save(slot));
    } catch { /* ignore */ }
    const list = readLS<Record<number, unknown>>(LS.saveList, {});
    delete list[slot];
    writeLS(LS.saveList, list);
    await api.deleteSave(slot);
  }
}

// Collection & endings (unlock sets), API + localStorage union.
export class Unlocks {
  collection = new Set<string>();
  endings = new Set<string>();

  async load(): Promise<void> {
    this.collection = new Set(readLS<string[]>(LS.collection, []));
    this.endings = new Set(readLS<string[]>(LS.endings, []));
    const c = await api.listCollection();
    const e = await api.listEndings();
    c?.forEach((x) => this.collection.add(x));
    e?.forEach((x) => this.endings.add(x));
  }

  async unlockCollectible(id: string): Promise<void> {
    if (this.collection.has(id)) return;
    this.collection.add(id);
    writeLS(LS.collection, [...this.collection]);
    await api.unlockCollection(id);
  }
  async unlockEnding(id: string): Promise<void> {
    if (this.endings.has(id)) return;
    this.endings.add(id);
    writeLS(LS.endings, [...this.endings]);
    await api.unlockEnding(id);
  }
}
