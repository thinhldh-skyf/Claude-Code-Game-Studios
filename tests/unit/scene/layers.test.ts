// Run: node --test --experimental-strip-types tests/unit/scene/layers.test.ts
// What a scene's picture shows in a given state: bgAlt picks the background, layers
// are drawn over it while their condition holds. Checked against the real chapter
// data, so a slip in a layer's condition shows up here and not only on screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sceneBg, sceneLayers } from "../../../web/src/engine/script.ts";
import type { GameState } from "../../../web/src/engine/state.ts";
import type { ChapterData, Scene } from "../../../web/src/engine/types.ts";

const c1 = JSON.parse(readFileSync(new URL("../../../content/chapters/c1.json", import.meta.url), "utf8")) as ChapterData;
const c2 = JSON.parse(readFileSync(new URL("../../../content/chapters/c2.json", import.meta.url), "utf8")) as ChapterData;

/** A plain state with the fields evalCond reads (the real class needs a browser). */
function makeState(flags: Record<string, unknown> = {}, opts: { items?: string[]; solved?: string[] } = {}): GameState {
  return {
    chapter: "c1", scene: "workshop", flags,
    inventory: new Map((opts.items ?? []).map((i) => [i, 1])), seen: new Set<string>(), solved: new Set(opts.solved ?? []),
    playtimeMs: 0, incense: 4, incenseCap: 6, held: null, env: {},
    getFlag: (k: string) => (flags[k] ?? null),
  } as unknown as GameState;
}

/** The one red-effigy layer showing, by its file name's position part. */
const redPlace = (flags: Record<string, unknown>): string[] =>
  sceneLayers(c1.scenes.workshop, makeState(flags)).filter((l) => l.includes("ao_do")).map((l) => l.replace(/^.*ao_do_(\d)_.*$/, "$1"));

test("a scene without bgAlt or layers shows its bg and nothing over it", () => {
  const scene: Scene = { id: "x", bg: "bg/a.jpg" };
  assert.equal(sceneBg(scene, makeState()), "bg/a.jpg");
  assert.deepEqual(sceneLayers(scene, makeState()), []);
});

test("the first bgAlt whose condition holds replaces bg", () => {
  const scene: Scene = { id: "x", bg: "bg/a.jpg", bgAlt: [{ when: { flag: "late" }, bg: "bg/b.jpg" }, { when: { flag: "early" }, bg: "bg/c.jpg" }] };
  assert.equal(sceneBg(scene, makeState({ early: true })), "bg/c.jpg");
  assert.equal(sceneBg(scene, makeState({ early: true, late: true })), "bg/b.jpg");
});

test("layers keep their order and a layer without a condition always shows", () => {
  const scene: Scene = { id: "x", layers: [{ img: "a" }, { img: "b", when: { flag: "f" } }, { img: "c" }] };
  assert.deepEqual(sceneLayers(scene, makeState()), ["a", "c"]);
  assert.deepEqual(sceneLayers(scene, makeState({ f: true })), ["a", "b", "c"]);
});

test("the red effigy: back of the workshop, then the aisle, then by the door", () => {
  assert.deepEqual(redPlace({}), ["1"]); // before the first visit is counted
  assert.deepEqual(redPlace({ workshop_visits: 1 }), ["1"]);
  for (const v of [2, 3, 4]) assert.deepEqual(redPlace({ workshop_visits: v }), ["2"], `visit ${v}`);
  for (const v of [5, 9]) assert.deepEqual(redPlace({ workshop_visits: v }), ["3"], `visit ${v}`);
});

test("salt stops the red effigy where it stood; pasting the last sheet drops it", () => {
  assert.deepEqual(redPlace({ workshop_visits: 7, workshop_salted: true }), ["2"]); // salted in the aisle
  assert.deepEqual(redPlace({ workshop_visits: 7, workshop_salted: true, red_salted_near: true }), ["3"]); // salted by the door
  assert.deepEqual(redPlace({ workshop_visits: 3, colors_done: true }), ["4"]);
  assert.deepEqual(redPlace({ workshop_visits: 6, workshop_salted: true, red_salted_near: true, colors_done: true }), ["4"]);
});

test("the frame and the bench effigy each show one state at a time", () => {
  const ws = (f: Record<string, unknown>) => sceneLayers(c1.scenes.workshop, makeState(f)).filter((l) => /khung|ban_/.test(l));
  assert.deepEqual(ws({}), ["bg/ws_layer_khung_thao_roi.webp", "bg/ws_layer_hinh_nhan_ban_tran.webp"]);
  assert.deepEqual(ws({ frame_done: true, colors_done: true }), ["bg/ws_layer_khung_da_dung.webp", "bg/ws_layer_hinh_nhan_ban_da_dan.webp"]);
});

test("the courtyard clock reads 00:00 once the petition is written", () => {
  assert.equal(sceneBg(c1.scenes.courtyard, makeState()), "bg/courtyard.jpg");
  assert.equal(sceneBg(c1.scenes.courtyard, makeState({}, { solved: ["petition"] })), "bg/courtyard_0000.jpg");
});

test("the salt bowl by the radio goes once the salt is taken; the Sửu drawer opens with the cabinet", () => {
  const room = (f: Record<string, unknown>, o = {}) => sceneLayers(c1.scenes.room, makeState(f, o));
  assert.ok(room({}).includes("bg/room_layer_bat_muoi_canh_dai.webp"));
  assert.ok(!room({}, { items: ["salt"] }).includes("bg/room_layer_bat_muoi_canh_dai.webp"));
  assert.ok(!room({ salt_taken: true }).includes("bg/room_layer_bat_muoi_canh_dai.webp"));
  assert.ok(!room({}).includes("bg/room_layer_ngan_suu_mo.webp"));
  assert.ok(room({}, { solved: ["cabinet"] }).includes("bg/room_layer_ngan_suu_mo.webp"));
});

test("the inner-sanctum door stands ajar once the divination is won", () => {
  assert.deepEqual(sceneLayers(c2.scenes.shrine, makeState()), []);
  assert.deepEqual(sceneLayers(c2.scenes.shrine, makeState({}, { solved: ["divination"] })), ["bg/c2_shrine_layer_cua_he.webp"]);
});
