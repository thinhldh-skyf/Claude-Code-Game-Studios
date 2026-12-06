// Run: node --test --experimental-strip-types tests/unit/puzzles/tape-deck.test.ts
// The tape deck (Ch.I "Băng của bà"): which stretch of tape plays at a reading, where
// winding leaks garbled words, and how a line is split into speaker and words.
// Checked against the real cassette puzzle, so a moved stop shows up here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { garbleAt, plainLine, segmentAt, splitSpeaker, tapeSegments, tapeWords, windTape } from "../../../web/src/engine/puzzles/check.ts";
import type { ChapterData, CounterPuzzle } from "../../../web/src/engine/types.ts";

const c1 = JSON.parse(readFileSync(new URL("../../../content/chapters/c1.json", import.meta.url), "utf8")) as ChapterData;
const tape = c1.scenes.room.puzzles!.cassette as CounterPuzzle;
const deck = tape.deck!;

test("the tape holds part 1 at 000, part 2 at 107 and grandma's message at the solution, in that order", () => {
  const segs = tapeSegments(tape);
  assert.deepEqual(segs.map((s) => s.start), [0, 107, tape.solution]);
  assert.deepEqual(segs.map((s) => s.solve), [false, false, true]);
  assert.equal(segs[2].lines.length, deck.solveLines.length);
});

test("play catches a stretch only from its start to a few counts after it", () => {
  const segs = tapeSegments(tape);
  assert.equal(segmentAt(segs, tape.solution, deck.catchWithin), 2);
  assert.equal(segmentAt(segs, tape.solution + deck.catchWithin, deck.catchWithin), 2);
  assert.equal(segmentAt(segs, tape.solution + deck.catchWithin + 1, deck.catchWithin), -1); // wound past it
  assert.equal(segmentAt(segs, tape.solution - 1, deck.catchWithin), -1); // still blank: play runs on into it
  assert.equal(segmentAt(segs, 150, deck.catchWithin), -1);
});

test("winding leaks garbled words just before and well after a stretch, and nothing on blank tape", () => {
  const segs = tapeSegments(tape);
  assert.equal(garbleAt(segs, 107 - deck.garbleBefore, deck.garbleBefore, deck.garbleAfter), 1);
  assert.equal(garbleAt(segs, 107 + deck.garbleAfter, deck.garbleBefore, deck.garbleAfter), 1);
  assert.equal(garbleAt(segs, 107 + deck.garbleAfter + 1, deck.garbleBefore, deck.garbleAfter), -1);
});

test("the counter stops at the start and at the tape's end", () => {
  assert.equal(windTape(0, -1, deck.end), 0);
  assert.equal(windTape(deck.end, 1, deck.end), deck.end);
  assert.equal(windTape(213, 1, deck.end), 214);
});

test("the step count pins a note when it has played", () => {
  const line = tapeSegments(tape)[1].lines.find((l) => l.text === "c1.tape.s2.2");
  assert.equal(line?.noteKey, "c1.tape.note214");
});

test("a line names its speaker before the colon and marks stressed words with a star", () => {
  assert.deepEqual(splitSpeaker("Bà: Minh à, bà đây."), { who: "Bà", body: "Minh à, bà đây." });
  assert.deepEqual(splitSpeaker("Băng rè. Một đoạn dài: chỉ có tiếng nước."), { who: "", body: "Băng rè. Một đoạn dài: chỉ có tiếng nước." });
  assert.deepEqual(tapeWords("một *chú *rể."), [{ text: "một", stress: false }, { text: "chú", stress: true }, { text: "rể.", stress: true }]);
  assert.equal(plainLine("là *hai *trăm bước"), "là hai trăm bước");
});
