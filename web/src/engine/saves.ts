// Pure helpers for the save slots, kept free of browser and network code so they can be
// unit-tested (tests/unit/saves/).

export interface SlotRow { slot: number; label: string; chapter: string; savedAt: string }

/** One row per slot 0..slots-1: whichever of the server's and this browser's copy was
 *  saved last (pickSave), else an empty row. `label` is the player's name for the save,
 *  or "": the screen shows "Chưa đặt tên"/"Untitled" in the player's language. */
export function slotRows(
  slots: number,
  remote: { slot: number; label?: string; chapter: string; updatedAt: string }[] | null | undefined,
  local: Record<number, { label: string; chapter: string; savedAt: string }>,
): SlotRow[] {
  const out: SlotRow[] = [];
  for (let i = 0; i < slots; i++) {
    const r = remote?.find((x) => x.slot === i);
    const fromServer = r ? { slot: i, label: r.label ?? "", chapter: r.chapter, savedAt: r.updatedAt } : null;
    const fromHere = local[i] ? { slot: i, label: local[i].label, chapter: local[i].chapter, savedAt: local[i].savedAt } : null;
    out.push(pickSave(fromServer, fromHere) ?? { slot: i, label: "", chapter: "", savedAt: "" });
  }
  return out;
}


// ---- the save file format ----

/** Bump when SaveState changes shape, and add the step from the old version to MIGRATIONS. */
export const SAVE_VERSION = 2;

type Json = string | number | boolean | null;

export interface SaveState {
  v: number; // format version (SAVE_VERSION when written)
  chapter: string;
  scene: string;
  flags: Record<string, Json>;
  inventory: Record<string, number>; // item id -> count
  seen: string[];
  solved: string[];
  playtimeMs: number;
  savedAt: string; // ISO time the save was taken (client clock)
}

/** migrations[n] turns a version-n save into version n+1. Each one only reshapes data;
 *  the shape check runs after the last. */
type Raw = Record<string, unknown>;
const MIGRATIONS: Record<number, (s: Raw) => Raw> = {
  // 1 → 2: saves had no `v`, and the oldest stored inventory as a list of ids.
  1: (s) => ({ ...s, inventory: Array.isArray(s.inventory) ? Object.fromEntries((s.inventory as unknown[]).map((id) => [id, 1])) : s.inventory }),
};

export type ParsedSave = { save: SaveState } | { error: "newer" } | { error: "broken"; field: string };

const isObj = (x: unknown): x is Raw => !!x && typeof x === "object" && !Array.isArray(x);
const isJson = (x: unknown) => x === null || ["string", "number", "boolean"].includes(typeof x);

/** Read a save from storage: migrate it to the current version, then check its shape.
 *  Missing optional parts default to empty; a part that is there but wrong refuses the
 *  whole save (and names it), so a corrupt file is never half-loaded. */
export function parseSave(raw: unknown): ParsedSave {
  if (!isObj(raw)) return { error: "broken", field: "save" };
  let s: Raw = raw;
  let v = s.v === undefined ? 1 : s.v;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1) return { error: "broken", field: "v" };
  if (v > SAVE_VERSION) return { error: "newer" };
  for (; v < SAVE_VERSION; v++) s = MIGRATIONS[v](s);

  const out = {
    v: SAVE_VERSION, chapter: s.chapter, scene: s.scene, flags: s.flags ?? {}, inventory: s.inventory ?? {},
    seen: s.seen ?? [], solved: s.solved ?? [], playtimeMs: s.playtimeMs ?? 0, savedAt: s.savedAt ?? "",
  };
  const ok: Record<string, boolean> = {
    chapter: typeof out.chapter === "string" && out.chapter !== "",
    scene: typeof out.scene === "string" && out.scene !== "",
    flags: isObj(out.flags) && Object.values(out.flags).every(isJson),
    inventory: isObj(out.inventory) && Object.values(out.inventory).every((n) => typeof n === "number" && n >= 0),
    seen: Array.isArray(out.seen) && out.seen.every((x) => typeof x === "string"),
    solved: Array.isArray(out.solved) && out.solved.every((x) => typeof x === "string"),
    playtimeMs: typeof out.playtimeMs === "number" && out.playtimeMs >= 0,
    savedAt: typeof out.savedAt === "string",
  };
  const bad = Object.keys(ok).find((k) => !ok[k]);
  return bad ? { error: "broken", field: bad } : { save: out as SaveState };
}

/** The scene to open a save in, given the chapter as it is now: the saved scene if it
 *  still exists, else where `sceneAliases` says it moved, else the chapter's start. */
export function resolveScene(scene: string, chapter: { startScene: string; scenes: Record<string, unknown>; sceneAliases?: Record<string, string> }): string {
  if (scene in chapter.scenes) return scene;
  const moved = chapter.sceneAliases?.[scene];
  return moved && moved in chapter.scenes ? moved : chapter.startScene;
}

/** Of the server's and this browser's copy of a slot, the one saved last. The local copy
 *  is newer when the save was made while the server could not be reached. */
export function pickSave<T extends { savedAt: string }>(remote: T | null, local: T | null): T | null {
  if (!remote || !local) return remote ?? local;
  return Date.parse(local.savedAt) > Date.parse(remote.savedAt) ? local : remote;
}
