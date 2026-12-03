// Which hint the HUD's "Hỏi bà" talks about, given where the player stands. Pure: the
// caller passes how to test a condition and whether a puzzle is solved, so this is
// unit-tested without the game (tests/unit/hints/).
import type { Action, ChapterData, Cond, Scene } from "./types";

type Plan = { id: string; when?: Cond; until: Cond }[] | undefined;

/** The first puzzle an action list can open (through if/else too). */
function firstPuzzle(acts: Action[] | undefined): string | undefined {
  for (const a of acts ?? []) {
    if (a.op === "puzzle") return a.puzzle;
    if (a.op === "if") {
      const p = firstPuzzle(a.then) ?? firstPuzzle(a.else);
      if (p) return p;
    }
  }
  return undefined;
}

/**
 * The hint id for the current scene, in this order:
 *  1. the scene's own hintPlan: its first step whose `when` holds and `until` doesn't;
 *     (a scene without a plan: the first unsolved puzzle behind a visible hotspot)
 *  2. the scene's `_scene` ladder, if it has one;
 *  3. the chapter's hintPlan: the route through the chapter, so a scene with nothing
 *     left to do still says where to go next (Ch1: the workshop after the well);
 *  4. "" — nothing to say.
 */
export function hintFor(
  scene: Scene, chapter: ChapterData | undefined,
  holds: (c: Cond | undefined) => boolean, solved: (puzzleId: string) => boolean,
): string {
  const step = (plan: Plan) => plan?.find((h) => holds(h.when) && !holds(h.until))?.id;
  let own: string | undefined;
  if (scene.hintPlan) own = step(scene.hintPlan);
  else for (const hs of scene.hotspots ?? []) {
    if (!holds(hs.requires)) continue;
    const p = firstPuzzle(hs.actions);
    if (p && !solved(p)) { own = p; break; }
  }
  return own ?? (scene.hints?._scene ? "_scene" : undefined) ?? step(chapter?.hintPlan) ?? "";
}
