// Run: node --test --experimental-strip-types tests/unit/content/validate.test.ts
// The reference rules in tools/content/validate-lib.mjs. Each rule is shown passing on a
// small chapter that is right, then failing on the same chapter with one thing broken.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkContent, checkPuzzle, engineRefs, keysOf, unreachableScenes } from "../../../tools/content/validate-lib.mjs";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const ASSETS = new Set(["bg/yard.jpg", "audio/sfx/bell.mp3"]);

/** A tiny chapter that passes every rule: two scenes, a choose puzzle, a gift, an ending. */
function fixture(): { game: Json; tables: Json; data: Json } {
  const data = {
    id: "c9",
    scenes: {
      yard: {
        id: "yard", bg: "bg/yard.jpg", titleKey: "c9.yard",
        hotspots: [
          { id: "door", x: 100, y: 300, labelKey: "c9.door", actions: [{ op: "goto", scene: "hall", transition: "fade" }] },
          { id: "box", x: 200, y: 300, labelKey: "c9.box", actions: [{ op: "puzzle", puzzle: "pick" }] },
        ],
        puzzles: {
          pick: {
            id: "pick", kind: "choose", titleKey: "c9.pick", answer: "b",
            options: [{ id: "a", labelKey: "c9.a" }, { id: "b", labelKey: "c9.b" }],
            wrongKeys: { a: "c9.wrong.a" },
            onSolve: [{ op: "give", item: "key" }, { op: "sound", sound: "bell" }, { op: "setFlag", flag: "opened" }],
          },
        },
      },
      hall: {
        id: "hall", titleKey: "c9.hall",
        hotspots: [{ id: "end", x: 10, y: 10, labelKey: "c9.end", requires: { all: [{ flag: "opened" }, { solved: "pick" }, { has: "key" }] },
          actions: [{ op: "unlockCollectible", id: "k9" }, { op: "ending", id: "true" }] }],
      },
    },
  };
  const game = {
    locales: ["vi", "en"],
    chapters: [{ id: "c9", titleKey: "c9.title", file: "chapters/c9.json", startScene: "yard", playable: true }],
    items: { key: { nameKey: "item.key" } },
    collection: [{ id: "k9", nameKey: "item.key", chapter: "c9" }],
    endings: [{ id: "true", nameKey: "ending.true.name" }],
  };
  const keys = ["c9.yard", "c9.door", "c9.box", "c9.pick", "c9.a", "c9.b", "c9.wrong.a", "c9.hall", "c9.end", "c9.title", "item.key", "ending.true.name", "ui.ok"];
  const table = Object.fromEntries(keys.map((k) => [k, k]));
  return { game, tables: { vi: { ...table }, en: { ...table } }, data };
}

function check(f: ReturnType<typeof fixture>, engine = { keys: ["ui.ok"], prefixes: ["ending."], flags: [] as string[] }) {
  return checkContent({
    game: f.game, tables: f.tables, engine,
    chapters: [{ info: f.game.chapters[0], data: f.data }],
    exists: (p: string) => ASSETS.has(p),
  });
}

test("a chapter whose references all resolve has no problems and no warnings", () => {
  const r = check(fixture());
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.warnings, []);
});

// ---- string keys: found by field name, not a hand list ----

test("any field ending in Key or Keys is read as a string key, maps included", () => {
  assert.deepEqual(keysOf({ dialLabelKey: "a", howKey: "b", refKeys: ["c"], trapKeys: { x: "d" }, key: "e", text: "f", options: ["g"], img: "h.png" }),
    ["a", "b", "c", "d", "e", "f", "g"]);
});

test("a key under a field the old hand list missed is reported when a locale lacks it", () => {
  const f = fixture();
  f.data.scenes.yard.puzzles.pick.confirmKey = "c9.confirm"; // confirmKey was not in the old list
  f.tables.vi["c9.confirm"] = "Xác nhận";
  const r = check(f);
  assert.deepEqual(r.problems, ["string c9.confirm missing in en"]);
});

test("a literal key the engine asks for must exist in every locale", () => {
  const r = check(fixture(), { keys: ["ui.ok", "ending.reached"], prefixes: [], flags: [] });
  assert.deepEqual(r.problems, ["engine string ending.reached missing in vi", "engine string ending.reached missing in en"]);
});

test("a key prefix the engine builds at run time must match some key", () => {
  const r = check(fixture(), { keys: [], prefixes: ["tip."], flags: [] });
  assert.deepEqual(r.problems, ["engine builds keys tip.… but vi has none", "engine builds keys tip.… but en has none"]);
});

test("the engine's t() keys, template prefixes and set flags are read from its source", () => {
  const src = 't("ending.reached"); t(`ending.${id}.name`); this.t("x", { n }); state.setFlag("tip:hint", true); setFlag(`note:${k}`)';
  assert.deepEqual(engineRefs([src]), { keys: ["ending.reached", "x"], prefixes: ["ending."], flags: ["tip:hint"] });
});

// ---- answers point at options that exist ----

test("a choose answer that is not one of its options is a problem", () => {
  const f = fixture();
  f.data.scenes.yard.puzzles.pick.answer = "c";
  assert.match(check(f).problems.join("\n"), /puzzle pick \(choose\) answer c is not one of its options \[a, b\]/);
});

test("wrongKeys naming an option the puzzle lacks is a problem", () => {
  const f = fixture();
  f.data.scenes.yard.puzzles.pick.wrongKeys = { z: "c9.wrong.a" };
  assert.match(check(f).problems.join("\n"), /wrongKeys names z/);
});

test("each puzzle kind's answer is checked against its own parts", () => {
  const base = { titleKey: "t", onSolve: [] };
  const cases: [Json, RegExp][] = [
    [{ id: "s", kind: "sequence", tiles: [{ id: "a" }, { id: "b" }], solution: ["a", "x"] }, /solution names tile x/],
    [{ id: "s", kind: "sequence", tiles: [{ id: "a" }, { id: "b" }], solution: ["a"], trapKeys: { a: "k" } }, /trap tile a is part of the solution/],
    [{ id: "s", kind: "sequence", layout: "swap", tiles: [{ id: "a" }, { id: "b" }], solution: ["b"] }, /swap solution orders 1 of 2 tiles/],
    [{ id: "m", kind: "match", left: [{ id: "l1" }, { id: "l2" }], right: [{ id: "r1" }], solution: { l1: "r9" } }, /pairs l1 with r9[\s\S]*left item l2 has no answer/],
    [{ id: "d", kind: "divination", refuseRow: "god", rows: [{ id: "god", options: [{ id: "a" }] }], answer: { god: "b" } }, /row god answer b is not one of its options/],
    [{ id: "i", kind: "incense", bowls: [{ id: "a" }], maxSticks: 3, answer: { bowl: "a", count: 5 } }, /answer count 5 is outside 1..3/],
    [{ id: "w", kind: "wheels", columns: [{ options: ["x", "y"] }], solution: [2] }, /column 0 answer 2 is outside its 2 options/],
    [{ id: "r", kind: "rotate", pieces: [{ id: "a", start: 0 }], solution: [4] }, /solution turn 4 is not 0..3/],
    [{ id: "c", kind: "codelock", digits: 4, solution: "123", groups: [{ size: 2 }, { size: 2 }] }, /solution "123" is not 4 digits/],
    [{ id: "c", kind: "codelock", digits: 4, solution: "1234", groups: [{ size: 2 }, { size: 1 }] }, /groups cover 3 of 4 digits/],
    [{ id: "n", kind: "counter", digits: 3, solution: 1000, stops: [] }, /does not fit 3 digits/],
    [{ id: "v", kind: "reveal", angleTarget: 120, tolerance: 2, revealKey: "k", max: 90 }, /angleTarget 120 is outside 0..90/],
    [{ id: "f", kind: "form", fields: [{ id: "name", labelKey: "k", answer: " " }] }, /field name has no answer/],
    [{ id: "a", kind: "assemble", pieces: [{ id: "a" }], solution: ["a", "b"] }, /solution names piece b/],
  ];
  for (const [p, re] of cases) {
    const out = checkPuzzle({ ...base, ...p }, "c9");
    assert.match(out.join("\n"), re, JSON.stringify(p));
  }
});

// ---- ids that must exist in game.json ----

test("unlocking a collectible, ending or chapter that game.json lacks is a problem", () => {
  const f = fixture();
  f.data.scenes.hall.hotspots[0].actions = [{ op: "unlockCollectible", id: "k8" }, { op: "unlockChapter", id: "c99" }, { op: "ending", id: "happy" }];
  const p = check(f).problems.join("\n");
  assert.match(p, /unlockCollectible k8 is not in game.json collection/);
  assert.match(p, /unlockChapter c99 is not a chapter/);
  assert.match(p, /ending happy is not in game.json endings/);
});

test("a collectible filed under a chapter that does not exist is a problem", () => {
  const f = fixture();
  f.game.collection[0].chapter = "c8";
  assert.deepEqual(check(f).problems, ["collectible k9 belongs to unknown chapter c8"]);
});

test("conditions on an unknown item or puzzle are problems", () => {
  const f = fixture();
  f.data.scenes.hall.hotspots[0].requires = { all: [{ lacks: "sword" }, { solved: "pik" }, { held: "lamp" }] };
  const p = check(f).problems.join("\n");
  assert.match(p, /lacks sword is not an item/);
  assert.match(p, /solved pik is not a puzzle/);
  assert.match(p, /held lamp is not an item/);
});

test("a continueScene that names no scene is a problem", () => {
  const f = fixture();
  f.data.scenes.hall.continueScene = "nowhere";
  assert.deepEqual(check(f).problems, ["c9/hall: continueScene nowhere missing"]);
});

// ---- warnings ----

test("a scene no goto leads to is a warning, not a problem", () => {
  const f = fixture();
  f.data.scenes.yard.hotspots[0].actions = [{ op: "say", text: "c9.door" }];
  const r = check(f);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.warnings, ["c9: no goto leads to scene(s) hall"]);
});

test("scenes reached through a chapter-level close-up or item action count as reachable", () => {
  const data = { scenes: { a: { id: "a" }, b: { id: "b" }, c: { id: "c" } },
    closeups: { x: { faces: [{}], action: { labelKey: "k", actions: [{ op: "goto", scene: "b" }] } } },
    itemActions: { lamp: [{ op: "goto", scene: "c" }] } };
  assert.deepEqual(unreachableScenes(data, "a"), []);
});

test("a sound with no file is a warning listing it", () => {
  const f = fixture();
  f.data.scenes.yard.puzzles.pick.onSolve.push({ op: "sound", sound: "gong" }, { op: "ambient", track: "rain" });
  const r = check(f);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.warnings, ["audio: 2 of 3 sounds have no file under content/assets/audio: ambient/rain, sfx/gong"]);
});

test("a flag read by a condition but never set is a warning", () => {
  const f = fixture();
  f.data.scenes.yard.puzzles.pick.onSolve = f.data.scenes.yard.puzzles.pick.onSolve.filter((a: Json) => a.op !== "setFlag");
  assert.deepEqual(check(f).warnings, ["flags read but never set: opened"]);
});

test("flags the engine sets, and note flags from note ops and close-up logs, count as set", () => {
  const f = fixture();
  f.data.scenes.hall.hotspots[0].requires = { all: [{ flag: "tip:hint" }, { flag: "note:c9.log" }, { flag: "note:c9.n" }] };
  f.data.scenes.yard.hotspots[1].actions.push({ op: "note", text: "c9.n" });
  f.data.closeups = { x: { kind: "look", titleKey: "c9.yard", faces: [{}], logKey: "c9.log" } };
  f.tables.vi["c9.log"] = f.tables.en["c9.log"] = f.tables.vi["c9.n"] = f.tables.en["c9.n"] = "x";
  const r = check(f, { keys: [], prefixes: [], flags: ["tip:hint"] });
  assert.deepEqual(r.warnings.filter((w) => w.startsWith("flags")), []);
});

// ---- sceneAliases (old scene id -> current, for saves made before a rename) ----

test("a scene alias must lead to a scene that exists and must not shadow a live one", () => {
  const f = fixture();
  f.data.sceneAliases = { porch: "hall", gone: "cellar", yard: "hall" };
  assert.deepEqual(check(f).problems, [
    "c9: sceneAliases gone -> cellar, which is not a scene",
    "c9: sceneAliases yard is still a scene, so saves in it never use the alias",
  ]);
});

test("a step of the chapter's hint route must have a ladder in the chapter's hints", () => {
  const f = fixture();
  f.data.hintPlan = [{ id: "to_hall", until: { flag: "opened" } }];
  assert.deepEqual(check(f).problems, ["c9: chapter hintPlan to_hall has no hint ladder in the chapter's hints"]);
});

test("a continueScene @ target the engine does not know is a problem", () => {
  const f = fixture();
  f.data.scenes.hall.continueScene = "@nextt";
  assert.deepEqual(check(f).problems, ["c9/hall: continueScene @nextt is not @menu, @chapters or @next"]);
});

test("@menu, @chapters and @next are all known continueScene targets", () => {
  for (const target of ["@menu", "@chapters", "@next"]) {
    const f = fixture();
    f.data.scenes.hall.continueScene = target;
    assert.deepEqual(check(f).problems, []);
  }
});

test("a close-up opened where the clock moves must not print a time that clock never shows", () => {
  const f = fixture();
  f.data.scenes.hall.clockAlt = [{ when: { flag: "opened" }, key: "c9.hall" }];
  f.data.scenes.hall.hotspots.push({ id: "desk", x: 50, y: 50, labelKey: "c9.end", actions: [{ op: "closeup", id: "desk" }] });
  f.data.closeups = { desk: { kind: "object", titleKey: "c9.end", placeKey: "c9.desk.place", faces: [{ visuals: [] }] } };
  f.tables.vi["c9.desk.place"] = "Gian thờ · 19:52";
  f.tables.en["c9.desk.place"] = "The altar room · 7:52 pm";
  assert.deepEqual(check(f).problems, ["c9/hall: closeup desk shows a time (c9.desk.place) the scene's clock never does"]);
  f.tables.vi["c9.desk.place"] = "Gian thờ";
  f.tables.en["c9.desk.place"] = "The altar room";
  assert.deepEqual(check(f).problems, []);
});

test("a close-up may name a time the moving clock itself shows", () => {
  const f = fixture();
  f.data.scenes.hall.clockAlt = [{ when: { flag: "opened" }, key: "c9.clock.late" }];
  f.data.scenes.hall.hotspots.push({ id: "clock", x: 50, y: 50, labelKey: "c9.end", actions: [{ op: "closeup", id: "clock" }] });
  f.data.closeups = { clock: { kind: "object", titleKey: "c9.end", placeKey: "c9.clock.place", faces: [{ visuals: [] }] } };
  for (const l of ["vi", "en"]) {
    f.tables[l]["c9.clock.late"] = "00:00";
    f.tables[l]["c9.clock.place"] = "Sân đình · 00:00";
  }
  assert.deepEqual(check(f).problems, []);
});
