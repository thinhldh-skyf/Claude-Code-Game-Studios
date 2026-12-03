// Data-driven puzzles. Each kind renders into a modal and resolves true (solved) or
// false (cancelled); the Game runs the puzzle's onSolve/onFail actions.
//
// One file per kind (./<kind>.ts) draws it; ./check.ts judges answers (pure, unit
// tested); ./shell.ts is the shared modal. A new kind is: its type in ../types.ts
// (added to AnyPuzzle), its file here, its line in RENDERERS (the compiler insists),
// its judging in check.ts with tests, and its answer rule in
// tools/content/validate-lib.mjs (checkPuzzle).
import type { AnyPuzzle } from "../types";
import type { PuzzleDeps } from "./shell";
import { almanac } from "./almanac";
import { choose } from "./choose";
import { codelock } from "./codelock";
import { counter } from "./counter";
import { divination } from "./divination";
import { form } from "./form";
import { incense } from "./incense";
import { match } from "./match";
import { assemble, sequence } from "./order";
import { reveal } from "./reveal";
import { rotate } from "./rotate";
import { search } from "./search";
import { tuning } from "./tuning";
import { wheels } from "./wheels";

export type { PuzzleDeps } from "./shell";

type Renderer<P> = (host: HTMLElement, def: P, deps: PuzzleDeps) => Promise<boolean>;

/** Every kind in AnyPuzzle, mapped to the function that draws it. */
const RENDERERS: { [K in AnyPuzzle["kind"]]: Renderer<Extract<AnyPuzzle, { kind: K }>> } = {
  codelock, sequence, choose, match, tuning, reveal, form, assemble, incense, counter, wheels, rotate, almanac, divination, search,
};

export function openPuzzle(host: HTMLElement, def: AnyPuzzle, deps: PuzzleDeps): Promise<boolean> {
  const render = RENDERERS[def.kind] as Renderer<AnyPuzzle> | undefined;
  // Content the type-check didn't see (an old cache, a hand-edited file): don't crash.
  if (!render) return Promise.resolve(false);
  return render(host, def, deps);
}
