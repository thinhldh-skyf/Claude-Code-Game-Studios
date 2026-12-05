// Run: node --test --experimental-strip-types tests/unit/audio/ambience.test.ts
// The ambient bed under each scene: walking between two places with the same bed
// must not restart it; a different bed cross-fades; a load that finishes after the
// player has moved on is dropped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AmbientPlayer, type AmbientBackend, type AmbientVoice } from "../../../web/src/engine/ambience.ts";

const FADE = 1.5;

/** A fake backend: records every voice it starts and what was done to it. Loads
 *  resolve only when the test calls release(track), so ordering is under control. */
function fakeBackend(missing: string[] = []) {
  const voices: { track: string; log: string[] }[] = [];
  const pending = new Map<string, () => void>();
  const backend: AmbientBackend = {
    start(track) {
      return new Promise<AmbientVoice | null>((resolve) => {
        pending.set(track, () => {
          if (missing.includes(track)) return resolve(null);
          const v = { track, log: [] as string[] };
          voices.push(v);
          resolve({
            setVolume: (vol, ramp) => v.log.push(`vol ${vol} ${ramp}`),
            stop: (after) => v.log.push(`stop ${after}`),
          });
        });
      });
    },
  };
  const release = async (track: string) => {
    pending.get(track)?.();
    pending.delete(track);
    await new Promise((r) => setImmediate(r));
  };
  return { backend, voices, release, starts: () => voices.length, pending };
}

test("the same bed again keeps playing instead of restarting", { timeout: 2000 }, async () => {
  // Arrange
  const f = fakeBackend();
  const p = new AmbientPlayer(f.backend, FADE, 0.5);
  const first = p.play("village_night");
  await f.release("village_night");
  await first;
  // Act: road → yard, both village_night
  await p.play("village_night");
  // Assert
  assert.equal(f.starts(), 1);
  assert.deepEqual(f.voices[0].log, [`vol 0.5 ${FADE}`]);
});

test("a different bed fades the old one out and the new one in", { timeout: 2000 }, async () => {
  // Arrange
  const f = fakeBackend();
  const p = new AmbientPlayer(f.backend, FADE, 0.5);
  const a = p.play("village_night");
  await f.release("village_night");
  await a;
  // Act
  const b = p.play("shrine");
  await f.release("shrine");
  await b;
  // Assert
  assert.deepEqual(f.voices[0].log, [`vol 0.5 ${FADE}`, `vol 0 ${FADE}`, `stop ${FADE}`]);
  assert.deepEqual(f.voices[1].log, [`vol 0.5 ${FADE}`]);
  assert.equal(p.current, "shrine");
});

test("null fades the bed out to silence", { timeout: 2000 }, async () => {
  const f = fakeBackend();
  const p = new AmbientPlayer(f.backend, FADE, 0.4);
  const a = p.play("pond_night");
  await f.release("pond_night");
  await a;
  await p.play(null);
  assert.deepEqual(f.voices[0].log.slice(1), [`vol 0 ${FADE}`, `stop ${FADE}`]);
  assert.equal(p.current, null);
});

test("a bed that finishes loading after the player moved on is stopped, not heard", { timeout: 2000 }, async () => {
  // Arrange: shrine is slow to load; the player walks on to the dark room first
  const f = fakeBackend();
  const p = new AmbientPlayer(f.backend, FADE, 0.5);
  const slow = p.play("shrine");
  const next = p.play("dark_inner");
  // Act: the dark room loads, then the shrine's late load lands
  await f.release("dark_inner");
  await next;
  await f.release("shrine");
  await slow;
  // Assert
  const shrine = f.voices.find((v) => v.track === "shrine")!;
  const dark = f.voices.find((v) => v.track === "dark_inner")!;
  assert.deepEqual(shrine.log, ["stop 0"]);
  assert.deepEqual(dark.log, [`vol 0.5 ${FADE}`]);
  assert.equal(p.current, "dark_inner");
});

test("a missing file stays silent and the next bed still plays", { timeout: 2000 }, async () => {
  const f = fakeBackend(["not_made_yet"]);
  const p = new AmbientPlayer(f.backend, FADE, 0.5);
  const a = p.play("not_made_yet");
  await f.release("not_made_yet");
  await a;
  const b = p.play("cemetery");
  await f.release("cemetery");
  await b;
  assert.equal(f.starts(), 1);
  assert.equal(f.voices[0].track, "cemetery");
});

test("a volume change reaches the playing bed quickly", { timeout: 2000 }, async () => {
  const f = fakeBackend();
  const p = new AmbientPlayer(f.backend, FADE, 0.5);
  const a = p.play("well_yard");
  await f.release("well_yard");
  await a;
  p.setVolume(0.2);
  assert.deepEqual(f.voices[0].log, [`vol 0.5 ${FADE}`, "vol 0.2 0.05"]);
});
