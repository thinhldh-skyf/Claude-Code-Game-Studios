// How each puzzle kind judges an answer, apart from how it is drawn. Pure functions of
// the puzzle's definition and the player's input, unit-tested in tests/unit/puzzles/.
// A judgement that is not a plain yes says which wrong line to show (a TextKey), or
// what the player still has to do; it never says what the right answer is.
import type {
  AssemblePuzzle, ChoosePuzzle, CodeLockPuzzle, CounterPuzzle, DivinationPuzzle, FormField, FormPuzzle,
  IncensePuzzle, MatchPuzzle, RotatePuzzle, SearchPuzzle, SequencePuzzle, TapeLine, TextKey, WheelsPuzzle,
} from "../types";

/** Solved, or not with the line to say (undefined: the generic "puzzle.wrong"). */
export type Verdict = { ok: true } | { ok: false; key?: TextKey };
const OK: Verdict = { ok: true };
const no = (key?: TextKey): Verdict => ({ ok: false, key });

// ---- codelock / counter ----

export const codeOpens = (def: CodeLockPuzzle, digits: number[]): boolean => digits.join("") === def.solution;
export const counterAt = (def: CounterPuzzle, pos: number): boolean => pos === def.solution;

// ---- the tape deck: what plays where ----

/** One recorded stretch of the tape. The last one is the solution. */
export interface TapeSegment { start: number; lines: TapeLine[]; solve: boolean }

/** The tape's recorded stretches in counter order: each stop, then the solution. */
export function tapeSegments(def: CounterPuzzle): TapeSegment[] {
  const note = (text: TextKey) => def.deck?.notes?.find((n) => n.lineKey === text)?.noteKey;
  const stops = def.stops.map((s) => ({ start: s.value, lines: s.lineKeys.map((text) => ({ text, noteKey: note(text) })), solve: false }));
  const sol = { start: def.solution, lines: def.deck?.solveLines ?? [], solve: true };
  return [...stops, sol].sort((a, b) => a.start - b.start);
}

/** The stretch PLAY starts at this reading: within `within` counts after its start. */
export const segmentAt = (segs: TapeSegment[], pos: number, within: number): number =>
  segs.findIndex((s) => pos >= s.start && pos <= s.start + within);

/** How long one count takes while playing blank tape: fast, but slow for the last
 *  `leadIn` counts before a stretch so its voice comes out of a little hiss. */
export const blankStepMs = (segs: TapeSegment[], pos: number, leadIn: number, slowMs: number, fastMs: number): number =>
  segs.some((s) => pos >= s.start - leadIn && pos < s.start) ? slowMs : fastMs;

/** The stretch winding passes through, so a voice chirps out (-1: blank tape). */
export const zoneAt = (segs: TapeSegment[], pos: number, before: number, after: number): number =>
  segs.findIndex((s) => pos >= s.start - before && pos <= s.start + after);

/** What the counter reads at an absolute position, reset at `offset`. */
export const counterShows = (pos: number, offset: number, digits: number): number => {
  const m = 10 ** digits;
  return (((pos - offset) % m) + m) % m;
};

/** The tape one step on, held between the head (0) and the tail. */
export const windTape = (pos: number, by: number, end: number): number => Math.max(0, Math.min(end, pos + by));

/** "Bà: Minh à…" → the speaker and the words; a line without a short name before a
 *  colon has no speaker. */
export function splitSpeaker(line: string): { who: string; body: string } {
  const m = /^([^:.!?…]{1,16}):\s+([\s\S]*)$/.exec(line);
  return m ? { who: m[1], body: m[2] } : { who: "", body: line };
}

/** The words of a line; a word written "*hai" is stressed. */
export const tapeWords = (body: string): { text: string; stress: boolean }[] =>
  body.split(/\s+/).filter(Boolean).map((w) => (w.startsWith("*") && w.length > 1 ? { text: w.slice(1), stress: true } : { text: w, stress: false }));

/** The line as plain text, stress marks taken out. */
export const plainLine = (line: string): string => line.replace(/(^|\s)\*(?=\S)/g, "$1");

// ---- sequence / assemble ----

/** Tiles picked into numbered slots. Wrong answers say which kind of wrong: a trap tile,
 *  the right tiles in the wrong order (orderKey), or not the right tiles. */
export function judgeOrder(def: SequencePuzzle | AssemblePuzzle, picked: string[]): Verdict {
  const sol = def.solution;
  if (picked.length === sol.length && picked.every((v, i) => v === sol[i])) return OK;
  const seq = def as SequencePuzzle; // assemble puzzles have neither trapKeys nor orderKey
  const trap = picked.find((id) => seq.trapKeys?.[id]);
  if (trap) return no(seq.trapKeys![trap]);
  const sameSet = picked.length === sol.length && [...picked].sort().join() === [...sol].sort().join();
  return no(sameSet && seq.orderKey ? seq.orderKey : def.wrongKey);
}

/** Tablets standing in a row (swap layout). Exactly reversed says mirrorKey. */
export function judgeSwap(def: SequencePuzzle, order: string[]): Verdict {
  if (order.every((v, i) => v === def.solution[i])) return OK;
  if (def.mirrorKey && [...order].reverse().every((v, i) => v === def.solution[i])) return no(def.mirrorKey);
  return no(def.wrongKey);
}

// ---- choose / match / incense / rotate ----

export function judgeChoice(def: ChoosePuzzle, optionId: string): Verdict {
  return optionId === def.answer ? OK : no(def.wrongKeys?.[optionId] ?? def.wrongKey);
}
export const matchSolved = (def: MatchPuzzle, assign: Record<string, string>): boolean =>
  def.left.every((l) => assign[l.id] === def.solution[l.id]);
export const incenseSolved = (def: IncensePuzzle, bowl: string | null, count: number): boolean =>
  bowl === def.answer.bowl && count === def.answer.count;
/** Sticks planted across the bowls: right only when every one is in the answer's bowl
 *  and there are as many as it asks. */
export const incensePlantedSolved = (def: IncensePuzzle, planted: Record<string, number>): boolean =>
  Object.entries(planted).every(([b, n]) => !n || b === def.answer.bowl) && (planted[def.answer.bowl] ?? 0) === def.answer.count;
/** Whether a point (stage px) falls inside a bowl's ellipse. */
export const inEllipse = (z: { x: number; y: number; w: number; h: number }, px: number, py: number): boolean => {
  const rx = z.w / 2, ry = z.h / 2;
  const dx = (px - z.x - rx) / rx, dy = (py - z.y - ry) / ry;
  return dx * dx + dy * dy <= 1;
};
/** Quarter turns per piece; a solution of 4 or more is the same as its remainder. */
export const pieceTurnedRight = (def: RotatePuzzle, i: number, turns: number): boolean => turns === def.solution[i] % 4;
export const rotateSolved = (def: RotatePuzzle, rot: number[]): boolean => rot.every((r, i) => pieceTurnedRight(def, i, r));

// ---- tuning / reveal ----

/** A dial or slider close enough to its target. */
export const withinTolerance = (value: number, target: number, tolerance: number): boolean =>
  Math.abs(value - target) <= tolerance;

// ---- divination ----

export type Cast = "thanh" | "am" | "tieu";
/** One cast of the two coins for the prayer as built. A mistake in the refused row is
 *  Âm (refused outright); any other mistake is Tiếu (laughed at); all right is Thánh.
 *  `pick` must have every row (see divinationMissing). */
export function castFor(def: DivinationPuzzle, pick: Record<string, string>): Cast {
  if (pick[def.refuseRow] !== def.answer[def.refuseRow]) return "am";
  return def.rows.every((r) => pick[r.id] === def.answer[r.id]) ? "thanh" : "tieu";
}
export const divinationMissing = (def: DivinationPuzzle, pick: Record<string, string>): boolean =>
  def.rows.some((r) => !pick[r.id]);
/** The cast log after one more cast: a refusal or a laugh ends the run, so the next
 *  cast starts a new one. Solved at `casts` Thánh in a row. */
export function addCast(def: DivinationPuzzle, log: Cast[], res: Cast): { log: Cast[]; solved: boolean } {
  const next = [...(log.length && log[log.length - 1] !== "thanh" ? [] : log), res];
  return { log: next, solved: res === "thanh" && next.length >= def.casts };
}

// ---- search ----

/** The marked spots: too few or too many marked ("need"), or how many marked are decoys. */
export function judgeSearch(def: SearchPuzzle, marked: Iterable<string>): { need: number } | { decoys: number } {
  const targets = def.spots.filter((p) => p.target);
  const m = [...marked];
  if (m.length !== targets.length) return { need: targets.length };
  return { decoys: m.filter((id) => !targets.some((p) => p.id === id)).length };
}

// ---- form ----

/** Case-, accent- and punctuation-insensitive: "GIỜ TÝ", "gio ty", "Giờ Tý." all match. */
export const normAnswer = (x: string): string =>
  x.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** A day/month: the first two numbers, whatever stands between them ("13/6", "13-06"). */
export const dayMonth = (x: string): string | null => {
  const m = x.match(/(\d{1,2})\D+(\d{1,2})/);
  return m ? `${+m[1]}/${+m[2]}` : null;
};
export function fieldRight(f: FormField, raw: string): boolean {
  const answers = [f.answer, ...(f.accept ?? [])];
  if (f.format === "dm") { const v = dayMonth(raw); return v !== null && answers.some((a) => dayMonth(a) === v); }
  const v = normAnswer(raw);
  return answers.some((a) => normAnswer(a) === v);
}
/** The fields whose value is wrong, in the form's order. */
export const wrongFields = (def: FormPuzzle, values: Record<string, string>): FormField[] =>
  def.fields.filter((f) => !fieldRight(f, values[f.id] ?? ""));

// ---- wheels ----

/** Columns set wrong, by index. */
export const wheelsWrongColumns = (def: WheelsPuzzle, idx: number[]): number[] =>
  def.solution.map((v, i) => (idx[i] !== v ? i : -1)).filter((i) => i >= 0);
// Nearly right (up to ui.wheelsNameUpTo columns off, config/game.yaml): wheels.ts names
// the first wrong column, so a careful player isn't left guessing. Mostly wrong: it says
// only that, so the columns can't be found one by one for free.
