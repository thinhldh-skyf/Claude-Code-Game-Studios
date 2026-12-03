// Run: node --test --experimental-strip-types tests/unit/puzzles/check.test.ts
// How each puzzle kind judges an answer (web/src/engine/puzzles/check.ts), apart from
// the DOM that draws it. Puzzle definitions here are small factories, not real content.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addCast, castFor, codeOpens, counterAt, dayMonth, divinationMissing, fieldRight, incenseSolved, judgeChoice,
  judgeOrder, judgeSearch, judgeSwap, matchSolved, normAnswer, rotateSolved, withinTolerance, wheelsWrongColumns,
  wrongFields,
} from "../../../web/src/engine/puzzles/check.ts";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const base = { titleKey: "t", onSolve: [] };
const def = (p: Json): Json => ({ ...base, ...p });

test("a code lock opens only on its exact digits", () => {
  const d = def({ id: "gate", kind: "codelock", digits: 4, solution: "0512" });
  assert.equal(codeOpens(d, [0, 5, 1, 2]), true);
  assert.equal(codeOpens(d, [5, 1, 2, 0]), false);
});

test("a tape counter plays the answer only at its solution", () => {
  const d = def({ id: "tape", kind: "counter", digits: 3, solution: 142, stops: [] });
  assert.equal(counterAt(d, 142), true);
  assert.equal(counterAt(d, 141), false);
});

// ---- order ----

const cabinet = def({ id: "cab", kind: "sequence", tiles: ["ty", "suu", "dan", "ngo"].map((id) => ({ id, labelKey: id })),
  solution: ["ty", "suu", "dan"], wrongKey: "wrong", orderKey: "order", trapKeys: { ngo: "trap" } });

test("picked tiles in the solution order solve the puzzle", () => {
  assert.deepEqual(judgeOrder(cabinet, ["ty", "suu", "dan"]), { ok: true });
});

test("a trap tile says its own line before anything else", () => {
  assert.deepEqual(judgeOrder(cabinet, ["ty", "ngo", "dan"]), { ok: false, key: "trap" });
});

test("the right tiles in the wrong order say orderKey; wrong tiles say wrongKey", () => {
  assert.deepEqual(judgeOrder(cabinet, ["dan", "suu", "ty"]), { ok: false, key: "order" });
  assert.deepEqual(judgeOrder(cabinet, ["ty", "suu"]), { ok: false, key: "wrong" });
});

test("swapped tablets exactly reversed say mirrorKey", () => {
  const d = def({ id: "tab", kind: "sequence", layout: "swap", tiles: [], solution: ["a", "b", "c"], mirrorKey: "mirror", wrongKey: "wrong" });
  assert.deepEqual(judgeSwap(d, ["a", "b", "c"]), { ok: true });
  assert.deepEqual(judgeSwap(d, ["c", "b", "a"]), { ok: false, key: "mirror" });
  assert.deepEqual(judgeSwap(d, ["b", "a", "c"]), { ok: false, key: "wrong" });
});

// ---- choose / match / incense / rotate / tolerance ----

test("a wrong option says its own line when it has one, else the puzzle's", () => {
  const d = def({ id: "tag", kind: "choose", options: [], answer: "b", wrongKey: "wrong", wrongKeys: { a: "near" } });
  assert.deepEqual(judgeChoice(d, "b"), { ok: true });
  assert.deepEqual(judgeChoice(d, "a"), { ok: false, key: "near" });
  assert.deepEqual(judgeChoice(d, "c"), { ok: false, key: "wrong" });
});

test("a match is solved only when every left item has its partner", () => {
  const d = def({ id: "m", kind: "match", left: [{ id: "x" }, { id: "y" }], right: [], solution: { x: "1", y: "2" } });
  assert.equal(matchSolved(d, { x: "1", y: "2" }), true);
  assert.equal(matchSolved(d, { x: "1" }), false);
});

test("incense needs the right bowl and the right number of sticks", () => {
  const d = def({ id: "i", kind: "incense", bowls: [], maxSticks: 5, answer: { bowl: "left", count: 3 } });
  assert.equal(incenseSolved(d, "left", 3), true);
  assert.equal(incenseSolved(d, "left", 2), false);
  assert.equal(incenseSolved(d, null, 3), false);
});

test("rotation compares quarter turns modulo a full turn", () => {
  const d = def({ id: "r", kind: "rotate", pieces: [], solution: [0, 5] });
  assert.equal(rotateSolved(d, [0, 1]), true);
  assert.equal(rotateSolved(d, [0, 2]), false);
});

test("a dial counts within its tolerance on either side, inclusive", () => {
  assert.equal(withinTolerance(37, 40, 3), true);
  assert.equal(withinTolerance(43, 40, 3), true);
  assert.equal(withinTolerance(44, 40, 3), false);
});

// ---- divination ----

const prayer = def({ id: "div", kind: "divination", casts: 3, refuseRow: "god", amKey: "am", tieuKey: "tieu", thanhKey: "thanh", castLabelKey: "n",
  rows: [{ id: "god", options: [] }, { id: "ask", options: [] }], answer: { god: "thanh_hoang", ask: "mieu" } });

test("a wrong god is refused (Âm), another mistake is laughed at (Tiếu), all right is Thánh", () => {
  assert.equal(castFor(prayer, { god: "tho_dia", ask: "mieu" }), "am");
  assert.equal(castFor(prayer, { god: "thanh_hoang", ask: "nha" }), "tieu");
  assert.equal(castFor(prayer, { god: "thanh_hoang", ask: "mieu" }), "thanh");
});

test("a prayer with a row left empty cannot be cast", () => {
  assert.equal(divinationMissing(prayer, { god: "thanh_hoang" }), true);
  assert.equal(divinationMissing(prayer, { god: "thanh_hoang", ask: "mieu" }), false);
});

test("three Thánh in a row solve it; a miss in between starts the run over", () => {
  let log: Json[] = [];
  for (const c of ["thanh", "thanh", "tieu", "thanh", "thanh"]) log = addCast(prayer, log, c).log;
  assert.deepEqual(log, ["thanh", "thanh"]); // the run restarted after the laugh
  assert.equal(addCast(prayer, log, "thanh").solved, true);
  assert.equal(addCast(prayer, ["thanh"], "thanh").solved, false);
});

// ---- search ----

test("a search wants exactly as many marks as targets, then counts the decoys among them", () => {
  const d = def({ id: "s", kind: "search", img: "x", countKey: "c", spots: [{ id: "a", target: true }, { id: "b", target: true }, { id: "c" }] });
  assert.deepEqual(judgeSearch(d, ["a"]), { need: 2 });
  assert.deepEqual(judgeSearch(d, ["a", "c"]), { decoys: 1 });
  assert.deepEqual(judgeSearch(d, new Set(["b", "a"])), { decoys: 0 });
});

// ---- form ----

test("typed answers ignore case, accents and punctuation", () => {
  const f = { id: "hour", labelKey: "k", answer: "Giờ Tý", accept: ["Rat"] };
  for (const typed of ["GIỜ TÝ", "gio ty", "Giờ Tý.", "  rat "]) assert.equal(fieldRight(f, typed), true, typed);
  assert.equal(fieldRight(f, "Giờ Sửu"), false);
});

test("a name typed without Vietnamese marks matches, đ included (Duc = Đức)", () => {
  assert.equal(normAnswer("Phạm Văn Đức"), "pham van duc");
  assert.equal(fieldRight({ id: "n", labelKey: "k", answer: "Phạm Văn Đức" }, "pham van duc"), true);
});

test("a day/month answer takes any separator and leading zeros", () => {
  assert.equal(dayMonth("13/06"), "13/6");
  const f = { id: "d", labelKey: "k", answer: "13/6", format: "dm" as const };
  for (const typed of ["13-06", "13.6", "ngày 13 tháng 6"]) assert.equal(fieldRight(f, typed), true, typed);
  assert.equal(fieldRight(f, "6/13"), false);
  assert.equal(fieldRight(f, "13"), false);
});

test("the wrong fields come back in the form's order", () => {
  const d = def({ id: "ledger", kind: "form", fields: [{ id: "a", answer: "14/7", format: "dm" }, { id: "b", answer: "8/2", format: "dm" }, { id: "c", answer: "Mận" }] });
  assert.deepEqual(wrongFields(d, { a: "14/7", b: "9/2" }).map((f) => f.id), ["b", "c"]);
});

// ---- wheels ----

test("wheels report which columns are set wrong", () => {
  const d = def({ id: "w", kind: "wheels", columns: [], solution: [1, 0, 2] });
  assert.deepEqual(wheelsWrongColumns(d, [1, 0, 2]), []);
  assert.deepEqual(wheelsWrongColumns(d, [0, 0, 1]), [0, 2]);
});
