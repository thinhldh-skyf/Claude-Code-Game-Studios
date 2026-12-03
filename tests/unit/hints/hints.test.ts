// Run: node --test --experimental-strip-types tests/unit/hints/hints.test.ts
// Which hint "Hỏi bà" gives where the player stands (web/src/engine/hints.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { hintFor } from "../../../web/src/engine/hints.ts";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
/** Conditions here are just flag names that are set or not. */
const world = (flags: string[], solvedIds: string[] = []) => ({
  holds: (c: Json) => !c || flags.includes(c.flag),
  solved: (id: string) => solvedIds.includes(id),
});

// Chapter 1's shape: the workshop's own steps are done once the well is pulled, and the
// way on (to the courtyard) only exists from the well yard.
const workshop: Json = { id: "workshop", hintPlan: [{ id: "frame", until: { flag: "frame_done" } }] };
const chapter: Json = { scenes: {}, hintPlan: [
  { id: "to_yard", until: { flag: "well_pulled" } },
  { id: "to_court", when: { flag: "well_pulled" }, until: { flag: "chapter_done" } },
] };

test("a scene's own unfinished step comes first", () => {
  const w = world([]);
  assert.equal(hintFor(workshop, chapter, w.holds, w.solved), "frame");
});

test("a scene with nothing left says where to go next, from the chapter's route", () => {
  const w = world(["frame_done", "well_pulled"]);
  assert.equal(hintFor(workshop, chapter, w.holds, w.solved), "to_court");
});

test("a scene's own _scene ladder is used before the chapter's route", () => {
  const w = world(["frame_done"]);
  assert.equal(hintFor({ ...workshop, hints: { _scene: { levels: [] } } }, chapter, w.holds, w.solved), "_scene");
});

test("a scene without a plan points at its first unsolved puzzle behind a visible hotspot", () => {
  const room: Json = { id: "room", hotspots: [
    { id: "a", requires: { flag: "never" }, actions: [{ op: "puzzle", puzzle: "hidden" }] },
    { id: "b", actions: [{ op: "if", cond: {}, then: [{ op: "puzzle", puzzle: "done" }] }] },
    { id: "c", actions: [{ op: "puzzle", puzzle: "cabinet" }] },
  ] };
  const w = world([], ["done"]);
  assert.equal(hintFor(room, chapter, w.holds, w.solved), "cabinet");
});

test("with nothing anywhere there is no hint", () => {
  const w = world(["frame_done", "well_pulled", "chapter_done"]);
  assert.equal(hintFor(workshop, chapter, w.holds, w.solved), "");
  assert.equal(hintFor(workshop, undefined, w.holds, w.solved), "");
});
