// The decision a scene timer makes each tick, kept pure so it can be unit-tested.
// game.ts owns the clock, the save and running the actions.

export interface TimerTick {
  elapsed: number; // ms already counted (persisted across visits)
  busy: boolean; // paused, in a dialogue, puzzle or menu
  requiresOk: boolean; // the timer's `requires` holds right now
  afterMs: number;
  tick: number; // ms per tick
  done: boolean; // the timer already fired once
}

/** One tick: how much time is counted now, and whether the timer fires. */
export function timerStep(s: TimerTick): { elapsed: number; fire: boolean } {
  const elapsed = !s.busy && s.requiresOk ? s.elapsed + s.tick : s.elapsed;
  // Fire only while the condition still holds and never twice: the persisted time
  // stays past due after firing, and re-entering the room must not replay it.
  return { elapsed, fire: !s.done && !s.busy && s.requiresOk && elapsed >= s.afterMs };
}
