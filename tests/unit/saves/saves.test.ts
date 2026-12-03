// Run: node --test --experimental-strip-types tests/unit/saves/saves.test.ts
// The save/load screen's slot list: server copy first, then this browser's, then empty.
import { test } from "node:test";
import assert from "node:assert/strict";
import { slotRows } from "../../../web/src/engine/saves.ts";

test("a server save with no name keeps an empty label so the screen can say Untitled in the player's language", () => {
  // Arrange
  const remote = [{ slot: 2, label: "", chapter: "c1", updatedAt: "2026-12-01T10:00:00Z" }];
  // Act
  const rows = slotRows(3, remote, {});
  // Assert
  assert.equal(rows[2].label, "");
});

test("each slot takes the server copy, else the local copy, else an empty row", () => {
  const remote = [{ slot: 1, label: "đình", chapter: "c2", updatedAt: "R" }];
  const local = { 1: { label: "old", chapter: "c1", savedAt: "L1" }, 2: { label: "nhà", chapter: "c1", savedAt: "L2" } };
  assert.deepEqual(slotRows(4, remote, local), [
    { slot: 0, label: "", chapter: "", savedAt: "" },
    { slot: 1, label: "đình", chapter: "c2", savedAt: "R" },
    { slot: 2, label: "nhà", chapter: "c1", savedAt: "L2" },
    { slot: 3, label: "", chapter: "", savedAt: "" },
  ]);
});
