// Play data for the admin: a play clock (real play time, which saves also keep) and an
// event queue sent to POST /api/events in batches. Pure: the browser parts (fetch,
// sendBeacon, the clock, random ids) come in through TelemetryDeps, so this is
// unit-tested without a page (tests/unit/telemetry/). The server's list of event types
// is server/internal/telemetry/telemetry.go `Types`; keep EventType the same.
import type { Tuning } from "./types";

export type EventType =
  | "session_start" | "heartbeat" | "session_end"
  | "chapter_start" | "chapter_end" | "scene_enter"
  | "puzzle_open" | "puzzle_wrong" | "puzzle_solve" | "puzzle_close"
  | "hint" | "error";

export interface TelemetryEvent {
  type: EventType;
  at: number; // unix ms
  chapter?: string;
  scene?: string;
  puzzle?: string;
  data?: Record<string, unknown>;
}

export interface SessionMeta { locale: string; viewportW: number; viewportH: number; version: string }

export interface TelemetryDeps {
  /** POST a batch body; resolves true if the server took it. */
  post: (body: string) => Promise<boolean>;
  /** Send a batch body while the page closes (navigator.sendBeacon). */
  beacon: (body: string) => boolean;
  now: () => number;
  sessionId: string;
  meta: () => SessionMeta;
  tuning: Tuning;
}

/**
 * Real play time: time counts while `playing` was last reported true. Each sample adds
 * the time since the previous one if the player was playing through it, and returns it
 * (the game adds it to the save's playtimeMs).
 */
export class PlayClock {
  private last: number | undefined;
  private playing = false;
  private totalMs = 0;
  sample(now: number, playingNow: boolean): number {
    const add = this.last !== undefined && this.playing ? Math.max(0, now - this.last) : 0;
    this.totalMs += add;
    this.last = now;
    this.playing = playingNow;
    return add;
  }
  get total(): number { return this.totalMs; }
}

export class Telemetry {
  readonly clock = new PlayClock();
  private queue: TelemetryEvent[] = [];
  private sending: Promise<void> | undefined;
  private errors = new Set<string>();
  private ended = false;

  private deps: TelemetryDeps;
  constructor(deps: TelemetryDeps) { this.deps = deps; }

  get enabled(): boolean { return this.deps.tuning.telemetry.enabled; }

  /** Queue an event; a full batch goes at once, the rest on the next flush. */
  track(type: EventType, fields: Omit<TelemetryEvent, "type" | "at"> = {}): void {
    if (!this.enabled || this.ended) return;
    this.queue.push({ type, at: this.deps.now(), ...fields });
    if (this.queue.length >= this.deps.tuning.telemetry.maxBatch) void this.flush();
  }

  /** An error, once per distinct message, up to telemetry.maxErrorsPerSession. */
  error(message: string, where: string, fields: Omit<TelemetryEvent, "type" | "at" | "data"> = {}): void {
    const key = `${where}:${message}`;
    if (this.errors.has(key) || this.errors.size >= this.deps.tuning.telemetry.maxErrorsPerSession) return;
    this.errors.add(key);
    this.track("error", { ...fields, data: { message: message.slice(0, 300), where: where.slice(0, 120) } });
  }

  /** Send what is queued, one batch at a time. A failed send is dropped, not retried:
   *  play data is worth less than not hammering a server that is down. */
  flush(): Promise<void> {
    // One sender at a time; a flush during a send waits for it (it drains the queue).
    if (this.sending) return this.sending;
    if (!this.queue.length) return Promise.resolve();
    this.sending = (async () => {
      try {
        while (this.queue.length) {
          const events = this.queue.splice(0, this.deps.tuning.telemetry.maxBatch);
          if (!(await this.deps.post(this.body(events, false)))) { this.queue = []; break; }
        }
      } finally {
        this.sending = undefined;
      }
    })();
    return this.sending;
  }

  /** The page is closing: queue session_end and hand everything to the beacon. */
  end(): void {
    if (!this.enabled || this.ended) return;
    this.track("session_end");
    this.ended = true;
    const max = this.deps.tuning.telemetry.maxBatch;
    while (this.queue.length) this.deps.beacon(this.body(this.queue.splice(0, max), true));
  }

  /** What is waiting to be sent (for tests). */
  get pending(): readonly TelemetryEvent[] { return this.queue; }

  private body(events: TelemetryEvent[], ended: boolean): string {
    return JSON.stringify({
      sessionId: this.deps.sessionId,
      meta: { ...this.deps.meta(), activeMs: Math.round(this.clock.total), ended },
      events,
    });
  }
}

/** A random (version 4) uuid from 16 random bytes; crypto.randomUUID needs https,
 *  and the game is also played over plain http on a LAN. */
export function uuid4(b: Uint8Array): string {
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
