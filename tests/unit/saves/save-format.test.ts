// Run: node --test --experimental-strip-types tests/unit/saves/save-format.test.ts
// What a save must survive across releases: an older format (migrated), a broken or
// newer file (refused with a reason, never half-loaded), a scene renamed or removed
// since it was written, and a local copy newer than the server's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SAVE_VERSION, parseSave, pickSave, resolveScene } from "../../../web/src/engine/saves.ts";

/** A current-format save; override fields per test. */
const save = (over: Record<string, unknown> = {}) => ({
  v: SAVE_VERSION, chapter: "c2", scene: "yard", flags: { lit: 2 }, inventory: { comb: 1 },
  seen: ["scene:road"], solved: ["divination"], playtimeMs: 1000, savedAt: "2026-12-01T10:00:00.000Z", ...over,
});

// ---- parseSave: version and shape ----

test("a current save parses unchanged", () => {
  const r = parseSave(save());
  assert.ok("save" in r);
  assert.deepEqual(r.save, save());
});

test("a save written before versioning (no v, inventory as a list) migrates to the current format", () => {
  const { v: _v, ...old } = save({ inventory: ["comb", "lamp"] });
  const r = parseSave(old);
  assert.ok("save" in r, JSON.stringify(r));
  assert.equal(r.save.v, SAVE_VERSION);
  assert.deepEqual(r.save.inventory, { comb: 1, lamp: 1 });
});

test("optional parts missing from a save default to empty rather than failing", () => {
  const r = parseSave({ v: SAVE_VERSION, chapter: "c1", scene: "road", savedAt: "2026-12-01T10:00:00.000Z" });
  assert.ok("save" in r, JSON.stringify(r));
  assert.deepEqual([r.save.flags, r.save.inventory, r.save.seen, r.save.solved, r.save.playtimeMs], [{}, {}, [], [], 0]);
});

test("a save from a newer version of the game is refused, not half-loaded", () => {
  const r = parseSave(save({ v: SAVE_VERSION + 1 }));
  assert.deepEqual(r, { error: "newer" });
});

test("a save with a broken field is refused and names the field", () => {
  for (const [field, value] of [["chapter", 3], ["flags", "x"], ["inventory", { comb: "one" }], ["seen", [1]], ["playtimeMs", "1s"]] as const) {
    const r = parseSave(save({ [field]: value }));
    assert.deepEqual(r, { error: "broken", field }, field);
  }
  assert.deepEqual(parseSave(null), { error: "broken", field: "save" });
  assert.deepEqual(parseSave("{}"), { error: "broken", field: "save" });
});

// ---- resolveScene: content changed since the save ----

const chapter = { startScene: "intro", scenes: { intro: {}, yard: {}, shrine_outer: {} }, sceneAliases: { shrine: "shrine_outer" } };

test("a scene that still exists is kept", () => {
  assert.equal(resolveScene("yard", chapter), "yard");
});

test("a scene renamed since the save follows the chapter's sceneAliases", () => {
  assert.equal(resolveScene("shrine", chapter), "shrine_outer");
});

test("a scene removed since the save falls back to the chapter's start scene", () => {
  assert.equal(resolveScene("cellar", chapter), "intro");
});

// ---- pickSave: local vs server copy ----

test("the local copy wins when it is newer than the server's (a save made offline)", () => {
  const remote = save({ savedAt: "2026-12-01T10:00:00.000Z", scene: "yard" });
  const local = save({ savedAt: "2026-12-01T11:00:00.000Z", scene: "shrine" });
  assert.equal(pickSave(remote, local)?.scene, "shrine");
});

test("the server copy wins when it is newer, and either one alone is used", () => {
  const remote = save({ savedAt: "2026-12-02T10:00:00.000Z", scene: "pond" });
  const local = save({ savedAt: "2026-12-01T11:00:00.000Z", scene: "shrine" });
  assert.equal(pickSave(remote, local)?.scene, "pond");
  assert.equal(pickSave(null, local)?.scene, "shrine");
  assert.equal(pickSave(remote, null)?.scene, "pond");
  assert.equal(pickSave(null, null), null);
});
