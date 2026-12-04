// Run: node --test --experimental-strip-types tests/unit/telemetry/telemetry.test.ts
// The play clock and the event queue the game sends to the admin's play data
// (web/src/engine/telemetry.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { PlayClock, Telemetry, uuid4 } from "../../../web/src/engine/telemetry.ts";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A Telemetry with a hand-turned clock that records what it sends. */
function rig(over: Json = {}) {
  let now = 1_000_000;
  const posts: Json[] = [];
  const beacons: Json[] = [];
  let up = true;
  const tel = new Telemetry({
    post: async (b) => { posts.push(JSON.parse(b)); return up; },
    beacon: (b) => { beacons.push(JSON.parse(b)); return true; },
    now: () => now,
    sessionId: "3f0c1a52-8f2e-4d55-9a54-5d0f6c1e2b7a",
    meta: () => ({ locale: "vi", viewportW: 1280, viewportH: 720, version: "0.2.0" }),
    tuning: { telemetry: { enabled: true, maxBatch: 3, maxErrorsPerSession: 2, flushMs: 10000, heartbeatMs: 30000, ...over } } as Json,
  });
  return { tel, posts, beacons, advance: (ms: number) => { now += ms; }, down: () => { up = false; } };
}

test("the play clock counts only the time the player was playing", () => {
  const c = new PlayClock();
  assert.equal(c.sample(0, true), 0); // starts playing
  assert.equal(c.sample(5000, false), 5000); // paused after 5 s
  assert.equal(c.sample(65000, true), 0); // a minute on the pause menu counts nothing
  assert.equal(c.sample(68000, true), 3000);
  assert.equal(c.total, 8000);
});

test("events wait for a flush and go out together with the session's meta", async () => {
  const { tel, posts, advance } = rig();
  tel.track("scene_enter", { chapter: "c1", scene: "altar" });
  advance(1000);
  tel.track("puzzle_open", { chapter: "c1", scene: "altar", puzzle: "cabinet" });
  assert.equal(posts.length, 0);
  await tel.flush();
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].events.map((e: Json) => [e.type, e.at]), [["scene_enter", 1_000_000], ["puzzle_open", 1_001_000]]);
  assert.equal(posts[0].sessionId, "3f0c1a52-8f2e-4d55-9a54-5d0f6c1e2b7a");
  assert.equal(posts[0].meta.locale, "vi");
  assert.equal(posts[0].meta.ended, false);
});

test("a full batch is sent at once, never more than maxBatch per send", async () => {
  const { tel, posts } = rig();
  for (let i = 0; i < 7; i++) tel.track("hint", { puzzle: `p${i}` });
  await tel.flush();
  assert.deepEqual(posts.map((p: Json) => p.events.length), [3, 3, 1]);
});

test("a failed send drops the batch instead of piling up retries", async () => {
  const { tel, posts, down } = rig();
  down();
  tel.track("hint");
  tel.track("hint");
  await tel.flush();
  assert.equal(posts.length, 1);
  assert.equal(tel.pending.length, 0);
});

test("closing the page sends session_end by beacon with the play time, and nothing after", () => {
  const { tel, beacons, advance } = rig();
  tel.clock.sample(0, true);
  tel.clock.sample(4000, true);
  tel.track("scene_enter");
  advance(10);
  tel.end();
  assert.equal(beacons.length, 1);
  assert.deepEqual(beacons[0].events.map((e: Json) => e.type), ["scene_enter", "session_end"]);
  assert.equal(beacons[0].meta.ended, true);
  assert.equal(beacons[0].meta.activeMs, 4000);
  tel.track("hint");
  assert.equal(tel.pending.length, 0);
});

test("the same error is reported once, and only up to the session's error cap", () => {
  const { tel } = rig({ maxBatch: 50 });
  tel.error("boom", "game.ts");
  tel.error("boom", "game.ts");
  tel.error("bang", "scene.ts");
  tel.error("third distinct", "x");
  assert.deepEqual(tel.pending.map((e) => e.data?.message), ["boom", "bang"]);
});

test("with telemetry off nothing is queued or sent", async () => {
  const { tel, posts, beacons } = rig({ enabled: false });
  tel.track("session_start");
  tel.end();
  await tel.flush();
  assert.equal(posts.length + beacons.length + tel.pending.length, 0);
});

test("a session id is a version 4 uuid the server will parse", () => {
  const id = uuid4(new Uint8Array(16).fill(255));
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
