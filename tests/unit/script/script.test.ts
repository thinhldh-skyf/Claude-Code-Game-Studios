// Run: node --test --experimental-strip-types tests/unit/script/script.test.ts
// The scripting layer the chapters are written in: conditions (evalCond) and the
// action runner (runActions). Every hotspot, puzzle result and timer in the
// content goes through these two functions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { evalCond, runActions, type Runtime } from "../../../web/src/engine/script.ts";
import type { GameState } from "../../../web/src/engine/state.ts";

/** A plain state with the fields evalCond reads (the real class needs a browser). */
function makeState(over: Partial<Record<string, unknown>> = {}): GameState {
  const flags: Record<string, unknown> = {};
  const s = {
    chapter: "c1", scene: "altar", flags,
    inventory: new Map<string, number>(), seen: new Set<string>(), solved: new Set<string>(),
    playtimeMs: 0, incense: 4, incenseCap: 6, held: null as string | null, env: {} as Record<string, unknown>,
    getFlag: (k: string) => (flags[k] ?? null),
    setFlag: (k: string, v: unknown = true) => { flags[k] = v; },
    incFlag: (k: string, by = 1) => { flags[k] = (typeof flags[k] === "number" ? (flags[k] as number) : 0) + by; },
    ...over,
  };
  return s as unknown as GameState;
}

/** A runtime that records what the action list asked for. */
function makeRuntime(state: GameState) {
  const log: string[] = [];
  const rt = {
    state,
    goto: (scene: string) => log.push(`goto:${scene}`),
    dialogue: async (lines: { text: string }[]) => { log.push(`say:${lines.map((l) => l.text).join("|")}`); },
    puzzle: async () => true,
    puzzleById: async (id: string) => { log.push(`puzzle:${id}`); return true; },
    sound: (id: string) => log.push(`sound:${id}`),
    music: () => {}, ambient: () => {},
    fx: (k: string) => log.push(`fx:${k}`),
    note: (k: string) => log.push(`note:${k}`),
    give: (item: string) => { state.inventory.set(item, (state.inventory.get(item) ?? 0) + 1); log.push(`give:${item}`); },
    take: (item: string) => { state.inventory.delete(item); log.push(`take:${item}`); },
    unlockCollectible: async () => {}, unlockChapter: () => {}, unlockEnding: async () => {},
    ending: (id: string) => log.push(`ending:${id}`),
    save: async () => { log.push("save"); },
    vision: async () => {}, document: async () => {}, inspect: async () => {},
    setIncense: (n: number) => { state.incense = n; log.push(`incense:${n}`); },
    drop: () => { state.held = null; },
    closeup: async (id: string) => { log.push(`closeup:${id}`); },
  };
  return { rt: rt as unknown as Runtime, log };
}

// ---- evalCond ----

test("no condition is always true", () => {
  assert.equal(evalCond(undefined, makeState()), true);
});

test("has / lacks look at the inventory", () => {
  const s = makeState();
  s.inventory.set("lamp", 1);
  assert.equal(evalCond({ has: "lamp" }, s), true);
  assert.equal(evalCond({ lacks: "lamp" }, s), false);
  assert.equal(evalCond({ has: "salt" }, s), false);
});

test("flag: truthy by default, eq / ne / gte / lte when given", () => {
  const s = makeState();
  s.setFlag("workshop_visits", 3);
  s.setFlag("radio_done", false);
  assert.equal(evalCond({ flag: "workshop_visits" }, s), true);
  assert.equal(evalCond({ flag: "radio_done" }, s), false);
  assert.equal(evalCond({ flag: "missing" }, s), false);
  assert.equal(evalCond({ flag: "workshop_visits", eq: 3 }, s), true);
  assert.equal(evalCond({ flag: "workshop_visits", ne: 3 }, s), false);
  assert.equal(evalCond({ flag: "workshop_visits", gte: 4 }, s), false);
  assert.equal(evalCond({ flag: "workshop_visits", lte: 3 }, s), true);
});

test("all / any / not combine", () => {
  const s = makeState();
  s.setFlag("a", true);
  assert.equal(evalCond({ all: [{ flag: "a" }, { not: { flag: "b" } }] }, s), true);
  assert.equal(evalCond({ any: [{ flag: "b" }, { flag: "c" }] }, s), false);
  assert.equal(evalCond({ not: { any: [{ flag: "b" }] } }, s), true);
});

test("seen / solved / held read their sets", () => {
  const s = makeState();
  s.seen.add("scene:altar");
  s.solved.add("tablets");
  s.held = "incense";
  assert.equal(evalCond({ seen: "scene:altar" }, s), true);
  assert.equal(evalCond({ solved: "tablets" }, s), true);
  assert.equal(evalCond({ solved: "cabinet" }, s), false);
  assert.equal(evalCond({ held: "incense" }, s), true);
});

test("incense: lt / gte and belowCap against the configured cap", () => {
  const s = makeState({ incense: 5 });
  assert.equal(evalCond({ incense: { lt: 5 } }, s), false);
  assert.equal(evalCond({ incense: { gte: 5 } }, s), true);
  assert.equal(evalCond({ incense: { belowCap: true } }, s), true); // cap 6
  s.incense = 6;
  assert.equal(evalCond({ incense: { belowCap: true } }, s), false);
});

test("env reads runtime switches (reduce scare, restoring a save)", () => {
  const s = makeState();
  s.env.reduceScare = true;
  assert.equal(evalCond({ env: "reduceScare" }, s), true);
  assert.equal(evalCond({ env: "restoring" }, s), false);
});

// ---- runActions ----

test("runs actions in order and changes state", async () => {
  const s = makeState();
  const { rt, log } = makeRuntime(s);
  await runActions([
    { op: "setFlag", flag: "radio_powered", value: true },
    { op: "give", item: "batteries" },
    { op: "incFlag", flag: "coins" },
    { op: "incFlag", flag: "coins", by: 2 },
    { op: "say", text: "c1.x" },
  ], rt);
  assert.equal(s.getFlag("radio_powered"), true);
  assert.equal(s.getFlag("coins"), 3);
  assert.deepEqual(log, ["give:batteries", "say:c1.x"]);
});

test("if runs then or else by the condition", async () => {
  const s = makeState();
  const { rt, log } = makeRuntime(s);
  const acts = [{ op: "if", cond: { flag: "lit_ba" }, then: [{ op: "say", text: "yes" }], else: [{ op: "say", text: "no" }] }] as const;
  await runActions(acts as never, rt);
  s.setFlag("lit_ba", true);
  await runActions(acts as never, rt);
  assert.deepEqual(log, ["say:no", "say:yes"]);
});

test("goto stops the rest of the list (the scene change takes over)", async () => {
  const s = makeState();
  const { rt, log } = makeRuntime(s);
  await runActions([{ op: "goto", scene: "yard" }, { op: "say", text: "never" }], rt);
  assert.deepEqual(log, ["goto:yard"]);
});

test("ending stops the rest of the list", async () => {
  const s = makeState();
  const { rt, log } = makeRuntime(s);
  await runActions([{ op: "ending", id: "true" }, { op: "say", text: "never" }], rt);
  assert.deepEqual(log, ["ending:true"]);
});

test("incense op adds to the count or sets it", async () => {
  const s = makeState({ incense: 2 });
  const { rt } = makeRuntime(s);
  await runActions([{ op: "incense", add: 1 }], rt);
  assert.equal(s.incense, 3);
  await runActions([{ op: "incense", set: 6 }], rt);
  assert.equal(s.incense, 6);
});

test("puzzle and closeup ops wait for the runtime", async () => {
  const s = makeState();
  const { rt, log } = makeRuntime(s);
  await runActions([{ op: "puzzle", puzzle: "cabinet" }, { op: "closeup", id: "toolbox" }, { op: "take", item: "lamp" }], rt);
  assert.deepEqual(log, ["puzzle:cabinet", "closeup:toolbox", "take:lamp"]);
});

test("undefined action list is a no-op", async () => {
  const { rt, log } = makeRuntime(makeState());
  await runActions(undefined, rt);
  assert.deepEqual(log, []);
});
