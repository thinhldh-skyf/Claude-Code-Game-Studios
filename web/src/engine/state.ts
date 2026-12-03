// Runtime game state + persistence. State is plain JSON so it serializes directly
// to Postgres (via the API) or localStorage (fallback).
import type { JsonValue, Locale } from "./types";
import { api } from "./api";
import { SAVE_VERSION, parseSave, pickSave, slotRows, type ParsedSave, type SaveState } from "./saves";

export type { SaveState } from "./saves";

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

/** A new player's settings: config/game.yaml's playerDefaults, in the game's default locale. */
export const newPlayerSettings = (locale: Locale, defaults: Omit<Settings, "locale">): Settings => ({ locale, ...defaults });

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
  incenseCap = Infinity; // hints.cap from /api/config, set at boot (not saved)
  incenseStart = 0; // hints.incenseStart from /api/config, set at boot: a save without a count gets it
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
      v: SAVE_VERSION,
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

  /** Take over a save that parseSave() accepted (current format, shape checked). */
  load(s: SaveState): void {
    this.chapter = s.chapter;
    this.scene = s.scene;
    this.flags = { ...s.flags };
    this.incense = typeof s.flags.__incense === "number" ? (s.flags.__incense as number) : this.incenseStart;
    delete this.flags.__incense;
    this.inventory = new Map(Object.entries(s.inventory));
    this.seen = new Set(s.seen);
    this.solved = new Set(s.solved);
    this.playtimeMs = s.playtimeMs;
    this.held = null;
  }
}

// Settings persistence (API + localStorage).
export class SettingsManager {
  value!: Settings; // set by load

  /** defaults: a new player's settings (newPlayerSettings), under what the player chose. */
  async load(defaults: Settings): Promise<void> {
    const local = readLS<Partial<Settings>>(LS.settings, {});
    // Until the player chooses, follow the system's "reduce motion" preference.
    const osReduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    this.value = { ...defaults, reduceMotion: defaults.reduceMotion || osReduce, ...local };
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

// Save/load across the configured number of slots (saves.slots). Slot 0 is the autosave.
export class SaveManager {
  constructor(private slots: number) {}

  async write(slot: number, state: SaveState, label: string): Promise<void> {
    writeLS(LS.save(slot), state);
    const list = readLS<Record<number, { label: string; chapter: string; savedAt: string }>>(LS.saveList, {});
    list[slot] = { label, chapter: state.chapter, savedAt: state.savedAt };
    writeLS(LS.saveList, list);
    await api.putSave(slot, state, label, state.chapter);
  }

  /** The slot's save, parsed: the newer of the server's and this browser's copy when
   *  both are good; a parse error when the only copy there is can't be used; null when
   *  the slot is empty. */
  async read(slot: number): Promise<ParsedSave | null> {
    const present = (r: unknown) => (r && typeof r === "object" && "chapter" in r ? parseSave(r) : null);
    const remote = present(await api.getSave(slot));
    const local = present(readLS<unknown>(LS.save(slot), null));
    const good = pickSave(remote && "save" in remote ? remote.save : null, local && "save" in local ? local.save : null);
    return good ? { save: good } : remote ?? local;
  }

  async list(): Promise<{ slot: number; label: string; chapter: string; savedAt: string }[]> {
    const remote = await api.listSaves();
    const local = readLS<Record<number, { label: string; chapter: string; savedAt: string }>>(LS.saveList, {});
    return slotRows(this.slots, remote, local);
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
