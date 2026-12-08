// Run: node --test --experimental-strip-types tests/unit/puzzles/incense-altar.test.ts
// The incense puzzle drawn as the altar (Ch.I, canvas "C1Incense"): sticks are planted
// across three bowls and lit together. Right only with the answer's count, every stick
// in the answer's bowl. Checked against the real puzzle, so a moved bowl shows up here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inEllipse, incensePlantedSolved } from "../../../web/src/engine/puzzles/check.ts";
import type { ChapterData, IncensePuzzle } from "../../../web/src/engine/types.ts";

const c1 = JSON.parse(readFileSync(new URL("../../../content/chapters/c1.json", import.meta.url), "utf8")) as ChapterData;
const altarScene = Object.values(c1.scenes).find((s) => s.puzzles?.incense);
const inc = altarScene!.puzzles!.incense as IncensePuzzle;
const none = (): Record<string, number> => Object.fromEntries(inc.bowls.map((b) => [b.id, 0]));
const with_ = (bowl: string, n: number) => ({ ...none(), [bowl]: n });

test("three sticks in the bowl before grandpa's photo are right", () => {
  assert.equal(inc.answer.bowl, "right");
  assert.equal(inc.answer.count, 3);
  assert.equal(incensePlantedSolved(inc, with_("right", 3)), true);
});

test("an even count or another count in the right bowl is wrong", () => {
  for (const n of [0, 1, 2, 4, 5, 6]) assert.equal(incensePlantedSolved(inc, with_("right", n)), false, `${n} sticks`);
});

test("three sticks in another bowl are wrong", () => {
  assert.equal(incensePlantedSolved(inc, with_("left", 3)), false);
  assert.equal(incensePlantedSolved(inc, with_("middle", 3)), false);
});

test("three in the right bowl plus one stray anywhere else is wrong", () => {
  assert.equal(incensePlantedSolved(inc, { ...with_("right", 3), middle: 1 }), false);
  assert.equal(incensePlantedSolved(inc, { ...with_("right", 3), left: 1 }), false);
});

test("a drop lands in a bowl only inside its ellipse, and the bowls do not overlap", () => {
  for (const b of inc.bowls) {
    const z = b.zone!;
    assert.equal(inEllipse(z, z.x + z.w / 2, z.y + z.h / 2), true, `${b.id} centre`);
    assert.equal(inEllipse(z, z.x + 1, z.y + 1), false, `${b.id} bounding-box corner is outside the ellipse`);
    for (const o of inc.bowls) if (o !== b) assert.equal(inEllipse(o.zone!, z.x + z.w / 2, z.y + z.h / 2), false, `${b.id} centre is not in ${o.id}`);
  }
});
