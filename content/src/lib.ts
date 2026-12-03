// Authoring helpers for chapter sources (content/src/cN.ts). A chapter source builds a
// typed ChapterData plus its player-facing strings; `npm run content:build` (in web/)
// writes content/chapters/cN.json and merges the strings into content/i18n/{vi,en}.json.
//
// Everything here is typed against the engine's content model, so `npm run typecheck`
// rejects a misspelled field, an unknown action op or a puzzle of the wrong shape before
// anything is built. Keep this file free of chapter-specific content.
import type {
  Action, ChapterData, CollectibleDef, Cond, DialogueLine, HintLadder, Hotspot, ItemDef, TextKey,
} from "../../web/src/engine/types.ts";

/** What a chapter source module exports as default. */
export interface ChapterSource {
  chapter: ChapterData;
  /** key -> [vi, en]; merged into content/i18n by the build. */
  strings: Record<TextKey, [string, string]>;
  /** Items this chapter introduces, merged into content/game.json `items` by id. */
  items?: Record<string, ItemDef>;
  /** Collectibles this chapter introduces, merged into content/game.json `collection` by id. */
  collection?: CollectibleDef[];
}

/** A string table for one chapter source. `S` registers a string and returns its key, so
 *  text sits next to the content that uses it. Registering the same key twice with
 *  different text is an authoring error and throws. */
export function stringTable(): { S: (key: TextKey, vi: string, en: string) => TextKey; table: Record<TextKey, [string, string]> } {
  const table: Record<TextKey, [string, string]> = {};
  const S = (key: TextKey, vi: string, en: string): TextKey => {
    const had = table[key];
    if (had && (had[0] !== vi || had[1] !== en)) throw new Error(`string ${key} registered twice with different text`);
    table[key] = [vi, en];
    return key;
  };
  return { S, table };
}

// ---- dialogue ----
/** A line spoken by a character (Minh by default). */
export const say = (text: TextKey, speaker: TextKey | null = "sp.minh"): DialogueLine => (speaker ? { text, speaker } : { text });
/** A narration line (no speaker). */
export const narr = (text: TextKey): DialogueLine => ({ text });
export const dlg = (...lines: DialogueLine[]): Action => ({ op: "dialogue", lines });

// ---- flow ----
export const IF = (cond: Cond, then: Action[], otherwise?: Action[]): Action =>
  otherwise ? { op: "if", cond, then, else: otherwise } : { op: "if", cond, then };
/** A flag condition; options such as `{ eq: 2 }` or `{ gte: 6 }` compare its value. */
export const flag = (name: string, cmp: Omit<Extract<Cond, { flag: string }>, "flag"> = {}): Cond => ({ flag: name, ...cmp });
export const setf = (name: string, value: string | number | boolean = true): Action => ({ op: "setFlag", flag: name, value });
export const goto = (scene: string, transition?: "cut" | "fade" | "slow"): Action =>
  transition ? { op: "goto", scene, transition } : { op: "goto", scene };
export const cc = (id: string): Action => ({ op: "closeup", id });
/** Run `actions` only the first time (sets `flagName` first). */
export const once = (flagName: string, actions: Action[]): Action => IF({ not: flag(flagName) }, [setf(flagName), ...actions]);
/** True when the player turned on reduce-scare. */
export const NOSCARE: Cond = { env: "reduceScare" };

// ---- hotspots ----
export const hs = (
  id: string, x: number, y: number, labelKey: TextKey, hintKey: TextKey | null, actions: Action[] = [],
  extra: Omit<Hotspot, "id" | "x" | "y" | "labelKey" | "hintKey" | "actions"> = {},
): Hotspot => ({ id, x, y, labelKey, ...(hintKey ? { hintKey } : {}), actions, ...extra });
/** An exit to another scene, drawn as a doorway. */
export const nav = (
  id: string, x: number, y: number, labelKey: TextKey, scene: string, hintKey: TextKey | null = null,
  extra: Omit<Hotspot, "id" | "x" | "y" | "labelKey" | "hintKey" | "actions" | "nav"> = {},
): Hotspot => hs(id, x, y, labelKey, hintKey, [goto(scene)], { nav: true, ...extra });

// ---- hints ----
/** A three-step hint ladder `<prefix>.hint.<id>.1..3`; `free` = a where-to-go signpost that costs no incense. */
export function ladder(
  S: (key: TextKey, vi: string, en: string) => TextKey, prefix: string, id: string,
  vi: [string, string, string], en: [string, string, string], free = false,
): HintLadder {
  const levels = vi.map((v, i) => S(`${prefix}.hint.${id}.${i + 1}`, v, en[i]));
  return free ? { levels, free: true } : { levels };
}
