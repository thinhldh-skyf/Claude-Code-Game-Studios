// Run: node --test --experimental-strip-types tests/unit/content/pipeline.test.ts
// The content pipeline that keeps chapters honest before they reach a player:
//   - tools/content/typecheck.mjs checks committed JSON against the engine's types,
//   - content/src/lib.ts is what chapter sources are written with,
//   - tools/content/build-lib.mjs merges chapter strings and items,
//   - tools/content/build.mjs --check proves committed JSON matches its source.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { mergeGame, mergeStrings, renderJson } from "../../../tools/content/build-lib.mjs";
import { flag, ladder, nav, once, say, stringTable } from "../../../content/src/lib.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FIX = "tests/unit/content/fixtures";
const run = (script: string, ...args: string[]) =>
  spawnSync(process.execPath, [resolve(ROOT, script), ...args], { cwd: ROOT, encoding: "utf8" });

// ---- typecheck.mjs ----

test("a chapter that matches the engine types passes the content type-check", () => {
  const r = run("tools/content/typecheck.mjs", `${FIX}/chapter-good.json`);
  assert.equal(r.status, 0, r.stderr);
});

test("an op typo, a misspelled field and a missing answer each fail the type-check at their JSON line", () => {
  const r = run("tools/content/typecheck.mjs", `${FIX}/chapter-bad.json`);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /chapter-bad\.json:9:\d+ error TS2820: Type '"gve"'/); // op "gve"
  assert.match(r.stderr, /chapter-bad\.json:25:\d+ error TS2353: .*'"lable"' does not exist in type 'Hotspot'/);
  assert.match(r.stderr, /chapter-bad\.json:29:\d+ error TS2322: .*not assignable to type 'AnyPuzzle'/); // no answer
  assert.match(r.stderr, /3 error\(s\)/);
});

// ---- content/src/lib.ts ----

test("registering one string key twice with different text throws", () => {
  const { S } = stringTable();
  S("c9.x", "một", "one");
  assert.doesNotThrow(() => S("c9.x", "một", "one")); // same text again is fine
  assert.throws(() => S("c9.x", "hai", "two"), /registered twice/);
});

test("authoring helpers build the action and hotspot shapes the engine reads", () => {
  const { S, table } = stringTable();
  assert.deepEqual(once("seen_door", [{ op: "shake" }]), {
    op: "if", cond: { not: { flag: "seen_door" } }, then: [{ op: "setFlag", flag: "seen_door", value: true }, { op: "shake" }],
  });
  assert.deepEqual(flag("lit", { gte: 6 }), { flag: "lit", gte: 6 });
  assert.deepEqual(say("k"), { text: "k", speaker: "sp.minh" });
  assert.deepEqual(nav("back", 60, 540, "lbl", "yard"), { id: "back", x: 60, y: 540, labelKey: "lbl", actions: [{ op: "goto", scene: "yard" }], nav: true });
  const l = ladder(S, "c9", "door", ["a", "b", "c"], ["A", "B", "C"], true);
  assert.deepEqual(l, { levels: ["c9.hint.door.1", "c9.hint.door.2", "c9.hint.door.3"], free: true });
  assert.deepEqual(table["c9.hint.door.2"], ["b", "B"]);
});

// ---- build-lib.mjs ----

test("chapter strings merge into both tables without touching other keys", () => {
  const r = mergeStrings({ a: "A-vi" }, { a: "A-en" }, [{ id: "c9", strings: { "c9.x": ["x-vi", "x-en"] } }]);
  assert.deepEqual(r.vi, { a: "A-vi", "c9.x": "x-vi" });
  assert.deepEqual(r.en, { a: "A-en", "c9.x": "x-en" });
  assert.deepEqual(r.errors, []);
});

test("the same key from two chapter sources with different text is an error", () => {
  const r = mergeStrings({}, {}, [
    { id: "c8", strings: { "puzzle.x": ["một", "one"] } },
    { id: "c9", strings: { "puzzle.x": ["hai", "two"] } },
  ]);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /puzzle\.x is declared by both c8 and c9/);
});

test("a key under a chapter's prefix that its source dropped is reported stale", () => {
  const r = mergeStrings({ "c9.old": "cũ", "c1.keep": "giữ" }, { "c9.old": "old", "c1.keep": "keep" }, [{ id: "c9", strings: {} }]);
  assert.deepEqual(r.stale, ["c9.old"]);
});

test("chapter items and collectibles merge into game.json by id", () => {
  const game = { items: { a: { nameKey: "a" } }, collection: [{ id: "k1", nameKey: "k1", chapter: "c1" }] };
  const out = mergeGame(game, [{ items: { b: { nameKey: "b" } }, collection: [{ id: "k1", nameKey: "k1b", chapter: "c1" }, { id: "k2", nameKey: "k2", chapter: "c9" }] }]);
  assert.deepEqual(Object.keys(out.items), ["a", "b"]);
  assert.deepEqual(out.collection.map((c: { nameKey: string }) => c.nameKey), ["k1b", "k2"]);
  assert.equal(game.collection[0].nameKey, "k1"); // input untouched
});

test("rendering the committed content files reproduces them byte for byte", () => {
  for (const [p, indent] of [["content/i18n/vi.json", 1], ["content/chapters/c2.json", 1], ["content/game.json", 2]] as const) {
    const raw = readFileSync(resolve(ROOT, p), "utf8");
    assert.equal(renderJson(JSON.parse(raw), indent), raw, p);
  }
});

// ---- build.mjs --check ----

test("the committed chapter JSON matches its source (content build is fresh)", () => {
  const out = execFileSync(process.execPath, [resolve(ROOT, "tools/content/build.mjs"), "--check"], { cwd: ROOT, encoding: "utf8" });
  assert.match(out, /content build is fresh/);
});
