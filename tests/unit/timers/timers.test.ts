// Run: node --test --experimental-strip-types tests/unit/timers/timers.test.ts
// Scene timers (Chapter 1's lamp-out scare in Grandma's room): time counts only
// while idle with `requires` holding, persists across visits, and fires once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { timerStep } from "../../../web/src/engine/timers.ts";

const base = { elapsed: 0, busy: false, requiresOk: true, afterMs: 3000, tick: 1000, done: false };

test("counts idle time while the condition holds and fires when due", () => {
  // Arrange
  let s = { ...base };
  const fired: boolean[] = [];
  // Act
  for (let i = 0; i < 3; i++) { const r = timerStep(s); fired.push(r.fire); s = { ...s, elapsed: r.elapsed }; }
  // Assert
  assert.deepEqual(fired, [false, false, true]);
});

test("does not count time while busy (paused, dialogue, puzzle)", () => {
  const r = timerStep({ ...base, elapsed: 2000, busy: true });
  assert.equal(r.elapsed, 2000);
  assert.equal(r.fire, false);
});

test("re-entering the room after the scare does not replay it", () => {
  // Arrange: the scare already fired; its own flag now makes `requires` false and
  // the persisted elapsed time is past afterMs.
  const after = { ...base, elapsed: 3000, requiresOk: false, done: true };
  // Act
  const r = timerStep(after);
  // Assert
  assert.equal(r.fire, false);
});

test("a timer whose condition stopped holding never fires, even if time is past due", () => {
  const r = timerStep({ ...base, elapsed: 5000, requiresOk: false });
  assert.equal(r.fire, false);
});
