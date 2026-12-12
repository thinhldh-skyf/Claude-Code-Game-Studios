// Run: node --test --experimental-strip-types tests/unit/puzzles/tape-deck.test.ts
// The tape deck (Ch.I "Băng của bà"): which stretch of tape plays at a position, where
// winding chirps with a voice, what the counter reads once it is off, and how a line is
// split into speaker and words.
// Checked against the real cassette puzzle, so a moved stop shows up here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { blankStepMs, counterShows, plainLine, segmentAt, splitSpeaker, tapeSegments, tapeWords, windTape, zoneAt } from "../../../web/src/engine/puzzles/check.ts";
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

test("play pressed anywhere inside a stretch catches it, and nothing past its end or before its start does", () => {
  const segs = tapeSegments(tape);
  assert.equal(segmentAt(segs, tape.solution, deck.catchWithin), 2);
  assert.equal(segmentAt(segs, tape.solution + deck.catchWithin, deck.catchWithin), 2);
  assert.equal(segmentAt(segs, tape.solution + deck.catchWithin + 1, deck.catchWithin), -1); // wound past it
  assert.equal(segmentAt(segs, tape.solution - 1, deck.catchWithin), -1); // still blank: play runs on into it
  assert.equal(segmentAt(segs, 150, deck.catchWithin), -1);
  // the window is wide enough that a held wind let go a little late still lands in it
  assert.ok(deck.catchWithin >= 20, "a late release (≈ 0.15 s at winding pace) must not miss the stretch");
  assert.equal(segmentAt(segs, 107 + 12, deck.catchWithin), 1);
  // the stretches never overlap, so a press inside one cannot start another
  assert.ok(107 + deck.catchWithin < tape.solution && deck.catchWithin < 107);
});

test("blank tape plays fast, but the last few counts before a voice play at speaking pace", () => {
  const segs = tapeSegments(tape);
  const step = (p: number) => blankStepMs(segs, p, deck.leadIn, deck.playMs, deck.blankMs);
  assert.ok(deck.blankMs < deck.playMs / 4, "blank tape runs at least four times faster");
  assert.equal(step(150), deck.blankMs);
  assert.equal(step(tape.solution - deck.leadIn - 1), deck.blankMs);
  assert.equal(step(tape.solution - deck.leadIn), deck.playMs);
  assert.equal(step(tape.solution - 1), deck.playMs);
  // waiting from the counter-off spot (192) to the message is a few seconds, not ~19
  const wait = Array.from({ length: tape.solution - 192 }, (_, i) => step(192 + i)).reduce((a, b) => a + b, 0);
  assert.ok(wait < 6000, `waited ${wait} ms`);
});

test("winding chirps just before and well after a stretch, and stays quiet on blank tape", () => {
  const segs = tapeSegments(tape);
  assert.equal(zoneAt(segs, 107 - deck.zoneBefore, deck.zoneBefore, deck.zoneAfter), 1);
  assert.equal(zoneAt(segs, 107 + deck.zoneAfter, deck.zoneBefore, deck.zoneAfter), 1);
  assert.equal(zoneAt(segs, 107 + deck.zoneAfter + 1, deck.zoneBefore, deck.zoneAfter), -1);
  assert.equal(zoneAt(segs, 107 - deck.zoneBefore - 1, deck.zoneBefore, deck.zoneAfter), -1);
});

test("the tape opens mid-way with the counter reading 000, so grandma's numbers are off until it is reset at the head", () => {
  assert.ok(deck.start > 0 && deck.start < 107, "the deck opens between part 1 and part 2");
  assert.equal(counterShows(deck.start, deck.start, tape.digits), 0);
  // part 2 then sits at a number grandma did not write
  assert.equal(counterShows(107, deck.start, tape.digits), 107 - deck.start);
  // the head reads below zero, wrapping round like a real counter
  assert.equal(counterShows(0, deck.start, tape.digits), 1000 - deck.start);
  // reset at the head: the counter and grandma's numbers agree
  assert.equal(counterShows(107, 0, tape.digits), 107);
  assert.equal(counterShows(tape.solution, 0, tape.digits), tape.solution);
});

test("the tape stops at its head and at its tail", () => {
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
