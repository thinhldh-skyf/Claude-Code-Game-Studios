// The tiny scripting layer that makes the game data-driven: condition evaluation
// and sequential (async) execution of action lists authored in the chapter JSON.
import type { Action, AnyPuzzle, Cond, DialogueLine, DocumentDef, JsonValue, Scene, TextKey, Transition } from "./types";
import type { GameState } from "./state";

// The engine services an action list can call. The Game orchestrator implements it.
export interface Runtime {
  state: GameState;
  goto(scene: string, transition?: Transition): void;
  dialogue(lines: DialogueLine[]): Promise<void>;
  puzzle(def: AnyPuzzle): Promise<boolean>;
  puzzleById(id: string): Promise<boolean>;
  sound(id: string): void;
  music(track: string | null): void;
  ambient(track: string | null): void;
  fx(kind: "shake" | "flicker"): void;
  /** Repaint the scene now, mid-chain, so a layer follows a flag the chain just set. */
  refresh?(): void;
  note(key: TextKey): void;
  give(item: string): void;
  take(item: string): void;
  unlockCollectible(id: string): Promise<void>;
  unlockChapter(id: string): void;
  unlockEnding(id: string): Promise<void>;
  ending(id: string): void;
  save(): Promise<void>;
  vision(img: string | undefined, text: TextKey | undefined, speaker: TextKey | undefined, soft: boolean, ghost?: "face", calm?: boolean, veil?: boolean): Promise<void>;
  document(doc: DocumentDef): Promise<void>;
  inspect(item: string): Promise<void>;
  setIncense(n: number): void;
  drop(): void;
  /** Open a close-up; resolves after it closes (and after its button's actions ran). */
  closeup(id: string): Promise<void>;
  /** Bumped when the game flow is aborted (menu, load, new chapter): a chain started
   *  under an older epoch stops at its next step. */
  epoch?(): number;
}

export function evalCond(cond: Cond | undefined, s: GameState): boolean {
  if (!cond) return true;
  if ("all" in cond) return cond.all.every((c) => evalCond(c, s));
  if ("any" in cond) return cond.any.some((c) => evalCond(c, s));
  if ("not" in cond) return !evalCond(cond.not, s);
  if ("has" in cond) return s.inventory.has(cond.has);
  if ("lacks" in cond) return !s.inventory.has(cond.lacks);
  if ("seen" in cond) return s.seen.has(cond.seen);
  if ("solved" in cond) return s.solved.has(cond.solved);
  if ("held" in cond) return s.held === cond.held;
  if ("incense" in cond) {
    const n = s.incense ?? 0;
    return (cond.incense.lt === undefined || n < cond.incense.lt) && (cond.incense.gte === undefined || n >= cond.incense.gte) &&
      (!cond.incense.belowCap || n < s.incenseCap);
  }
  if ("env" in cond) { const v = s.env[cond.env]; return v !== undefined && v !== null && v !== false && v !== 0; }
  if ("flag" in cond) {
    const v = s.getFlag(cond.flag);
    if (cond.eq !== undefined) return v === cond.eq;
    if (cond.ne !== undefined) return v !== cond.ne;
    if (cond.gte !== undefined) return typeof v === "number" && v >= cond.gte;
    if (cond.lte !== undefined) return typeof v === "number" && v <= cond.lte;
    return v !== null && v !== false && v !== 0;
  }
  return true;
}

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Execute an action list in order. Dialogue and puzzles pause the chain. A goto
 *  stops further actions (scene change takes over). */
export async function runActions(actions: Action[] | undefined, rt: Runtime): Promise<void> {
  if (!actions) return;
  const ep = rt.epoch?.();
  for (const a of actions) {
    if (rt.epoch && rt.epoch() !== ep) return;
    switch (a.op) {
      case "goto":
        rt.goto(a.scene, a.transition);
        return; // scene change supersedes the rest
      case "setFlag":
        rt.state.setFlag(a.flag, a.value as JsonValue ?? true);
        break;
      case "incFlag":
        rt.state.incFlag(a.flag, a.by ?? 1);
        break;
      case "give":
        rt.give(a.item);
        break;
      case "take":
        rt.take(a.item);
        break;
      case "say":
        await rt.dialogue([{ speaker: a.speaker, text: a.text }]);
        break;
      case "dialogue":
        await rt.dialogue(a.lines);
        break;
      case "sound":
        rt.sound(a.sound);
        break;
      case "music":
        rt.music(a.track);
        break;
      case "ambient":
        rt.ambient(a.track);
        break;
      case "puzzle":
        // Opens a puzzle defined on the current scene by id and waits for it.
        await rt.puzzleById(a.puzzle);
        break;
      case "unlockCollectible":
        await rt.unlockCollectible(a.id);
        break;
      case "unlockChapter":
        rt.unlockChapter(a.id);
        break;
      case "unlockEnding":
        await rt.unlockEnding(a.id);
        break;
      case "ending":
        rt.ending(a.id);
        return;
      case "note":
        rt.note(a.text);
        break;
      case "if":
        if (evalCond(a.cond, rt.state)) await runActions(a.then, rt);
        else await runActions(a.else, rt);
        break;
      case "shake":
        rt.fx("shake");
        break;
      case "flicker":
        rt.fx("flicker");
        break;
      case "refresh":
        rt.refresh?.();
        break;
      case "wait":
        await delay(a.ms);
        break;
      case "save":
        await rt.save();
        break;
      case "vision":
        await rt.vision(a.img, a.text, a.speaker, !!a.soft, a.ghost, !!a.calm, !!a.veil);
        break;
      case "document":
        await rt.document(a.doc);
        break;
      case "inspect":
        await rt.inspect(a.item);
        break;
      case "incense":
        rt.setIncense(a.add != null ? (rt.state.incense ?? 0) + a.add : a.set ?? rt.state.incense ?? 0);
        break;
      case "drop":
        rt.drop();
        break;
      case "closeup":
        await rt.closeup(a.id);
        break;
    }
  }
}

/** The background a scene shows now: the first bgAlt whose `when` holds, else bg. */
export function sceneBg(scene: Scene, state: GameState): string | undefined {
  return scene.bgAlt?.find((b) => evalCond(b.when, state))?.bg ?? scene.bg;
}

/** The transparent layers drawn over a scene's background now, bottom first. */
export function sceneLayers(scene: Scene, state: GameState): string[] {
  return (scene.layers ?? []).filter((l) => !l.when || evalCond(l.when, state)).map((l) => l.img);
}
