// Content model for the data-driven engine. Every piece of game content — scenes,
// hotspots, dialogue, puzzles, chapters — is described by these types and lives in
// JSON under /content. Code never hardcodes story, text, numbers or layout.

export type Locale = "vi" | "en";
export type TextKey = string; // key into the i18n string tables
export type JsonValue = string | number | boolean | null;

export interface GameConfig {
  version: string;
  locales: Locale[];
  defaultLocale: Locale;
  titleKey: TextKey;
  taglineKey: TextKey;
  chapters: ChapterInfo[];
  items: Record<string, ItemDef>;
  collection: CollectibleDef[];
  endings: EndingDef[];
}

/**
 * The game's tunable settings, from GET /api/config: config/game.yaml's defaults with
 * the admin's overrides applied (the server checks every value against the YAML's
 * ranges and rules). Only client- and both-scoped settings are sent. The YAML is the
 * source; this type mirrors it, and a Go test checks that every `tuning.<group>.<key>`
 * read in web/src names a client setting there.
 */
export interface Tuning {
  hints: { incenseStart: number; perSolve: number; cap: number; pityCheckMs: number; pityAfterMs: number; pityGrant: number };
  saves: { slots: number; autosaveDebounceMs: number };
  ui: {
    tipMs: number; tipMinMs: number; toastMs: number; typewriterMsPerChar: number; puzzleCloseMs: number;
    wheelsTypeaheadMs: number; wheelsNameUpTo: number; preloadDelayMs: number;
  };
  audio: { ambientFactor: number; ambientFadeMs: number };
  telemetry: { enabled: boolean; flushMs: number; heartbeatMs: number; maxBatch: number; maxErrorsPerSession: number };
  settingsScreen: { textScaleMin: number; textScaleMax: number; textScaleStep: number };
  playerDefaults: {
    textScale: number; reduceMotion: boolean; reduceScare: boolean; highContrast: boolean;
    colorblind: "none" | "protan" | "deutan" | "tritan";
    volMaster: number; volMusic: number; volSfx: number; volVoice: number; autosave: boolean;
  };
}

export interface ChapterInfo {
  id: string;
  numeral: string;
  titleKey: TextKey;
  subtitleKey?: TextKey;
  order: number;
  file: string;
  startScene: string;
  unlockedByDefault: boolean;
  puzzleCount: number;
  playable: boolean; // false = data stub (navigable preview, not fully built yet)
}

export interface ItemDef {
  nameKey: TextKey;
  descKey?: TextKey;
  icon?: string;
  keepsake?: string; // keepsake numeral ("I".."X") when the item is a chapter keepsake
}
export interface CollectibleDef {
  id: string;
  nameKey: TextKey;
  descKey?: TextKey;
  icon?: string;
  chapter: string;
  kind?: "keepsake" | "paper"; // paper = hidden paper figure (counted, not listed)
}
export interface EndingDef {
  id: string;
  nameKey: TextKey;
  descKey?: TextKey; // the line on the endings screen
  bodyKey: TextKey; // what the ending itself says when it is reached
}

export interface ChapterData {
  id: string;
  scenes: Record<string, Scene>;
  /** Puzzles reachable from anywhere in the chapter (e.g. from an inventory item). */
  puzzles?: Record<string, AnyPuzzle>;
  /** The route through the chapter, for "Hỏi bà" in a scene with nothing left to do:
   *  its first step whose `when` holds and `until` doesn't (see engine/hints.ts). */
  hintPlan?: { id: string; when?: Cond; until: Cond }[];
  /** Hint ladders by puzzle/hint id; a scene's own `hints` take precedence. */
  hints?: Record<string, HintLadder>;
  /** What "Xem" (inspect) does for an item in this chapter. Default: say its description. */
  itemActions?: Record<string, Action[]>;
  /** Close-ups by id, opened by the `closeup` action and re-opened from the journal. */
  closeups?: Record<string, CloseupDef>;
  /** Scenes renamed or merged since a release: old id -> current id. A save made in an
   *  old scene opens in its new one (a scene with no alias falls back to startScene). */
  sceneAliases?: Record<string, string>;
  /** Chapter pages for the journal's family-tree tab. */
  journal?: { family?: { requires?: Cond; titleKey: TextKey; bodyKeys: TextKey[] } };
}

// ---- condition DSL ----
export type Cond =
  | { flag: string; eq?: JsonValue; ne?: JsonValue; gte?: number; lte?: number }
  | { has: string }
  | { lacks: string }
  | { seen: string }
  | { solved: string }
  | { all: Cond[] }
  | { any: Cond[] }
  | { not: Cond }
  | { held: string } // the item currently held in hand
  | { env: string } // runtime switch, e.g. "reduceScare" (from settings)
  | { incense: { lt?: number; gte?: number; belowCap?: boolean } }; // the hint-incense count (belowCap: under the configured hints.cap)

// ---- action DSL ----
/** How a goto changes scene: cut (at once, the default), fade, or a slow fade. */
export type Transition = "cut" | "fade" | "slow";
export type Action =
  | { op: "goto"; scene: string; transition?: Transition }
  | { op: "setFlag"; flag: string; value?: JsonValue }
  | { op: "incFlag"; flag: string; by?: number }
  | { op: "give"; item: string }
  | { op: "take"; item: string }
  | { op: "say"; speaker?: TextKey; text: TextKey }
  | { op: "dialogue"; id?: string; lines: DialogueLine[] }
  | { op: "sound"; sound: string }
  | { op: "music"; track: string | null }
  | { op: "ambient"; track: string | null }
  | { op: "puzzle"; puzzle: string }
  | { op: "unlockCollectible"; id: string }
  | { op: "unlockChapter"; id: string }
  | { op: "unlockEnding"; id: string }
  | { op: "ending"; id: string }
  | { op: "note"; text: TextKey }
  | { op: "if"; cond: Cond; then: Action[]; else?: Action[] }
  | { op: "shake" }
  | { op: "flicker" }
  | { op: "refresh" } // repaint the scene mid-chain (a layer follows a flag just set)
  | { op: "wait"; ms: number }
  | { op: "save" }
  | { op: "vision"; img?: string; text?: TextKey; speaker?: TextKey; soft?: boolean; ghost?: "face"; /** No white flash: a picture that creeps in, not a jump scare. */ calm?: boolean; /** When softened (reduce scares), hide what the picture shows: only a dark, blurred shape is left. */ veil?: boolean }
  | { op: "document"; doc: DocumentDef }
  | { op: "inspect"; item: string }
  | { op: "incense"; set?: number; add?: number } // set the hint-incense count, or add to it
  | { op: "drop" }
  | { op: "closeup"; id: string }; // open the chapter's close-up `id` and wait for it

// ---- close-ups (cận cảnh) ----
/** One picture on the close-up stage. */
export interface CloseupVisual {
  img: string;
  w?: number; // card size in px (default 300×375)
  h?: number;
  pos?: string; // CSS object-position
  captionKey?: TextKey;
  altKey?: TextKey; // what the picture shows, for screen readers (no visible caption)
  icon?: string; // a small item picture pinned on the card (e.g. the votive note under the lantern)
  ghost?: "girl" | "eyes" | "facing"; // a state drawn over the picture
  dim?: boolean; // greyed (an earlier state shown for comparison)
  hand?: boolean; // the caption is handwriting copied off the thing, not a label
  /** "contain": show the whole picture (an item's own art) on a dark lamp-lit mat,
   *  instead of cropping it to fill the card. */
  fit?: "contain";
  /** The size is part of the story (the red effigy comes a step closer each visit):
   *  the close-up never enlarges this face to fill its space. */
  keepSize?: boolean;
}
/** A readable surface: a letter, an inscription, a register page. */
export interface CloseupPaper {
  style?: "paper" | "stone" | "letter";
  titleKey?: TextKey;
  lineKeys: TextKey[];
  /** Indices into lineKeys drawn scraped out (knife marks over the text). */
  scraped?: number[];
  /** Indices drawn as the heading of a group. */
  heads?: number[];
  columns?: number; // long lists (the register) flow into columns to fit the stage
  signatureKey?: TextKey;
}
export interface CloseupCalendar {
  year: number;
  month: number; // solar
  crossUntil?: number; // days 1..n struck through by hand
  circle?: number[]; // days ringed in red
  noteKey?: TextKey; // handwriting under the grid
  subtitleKey?: TextKey;
}
export interface CloseupFace {
  visuals?: CloseupVisual[];
  paper?: CloseupPaper;
  calendar?: CloseupCalendar;
  zodiac?: boolean; // the almanac's back cover: the 12-animal table
  angle?: number; // a knife cut drawn at this angle from the edge (degrees), copied by hand
  notesKeys?: TextKey[]; // "Minh để ý thấy"
  sayKey?: TextKey; // the line Minh says looking at it
  speaker?: TextKey; // defaults to Minh
  flipKey?: TextKey; // label of the Lật button that leads AWAY from this face
}
export interface CloseupDef {
  kind: "look" | "take";
  titleKey: TextKey;
  placeKey?: TextKey; // "Gốc đa đầu làng · 19:22"
  bg?: string; // blurred backdrop; defaults to the current scene's
  faces: CloseupFace[];
  /** The primary button (Nhặt, Thò tay vào tay áo…). Its actions run after the close-up closes. */
  action?: {
    labelKey: TextKey; actions: Action[]; requires?: Cond;
    /** Sound when pressed (default "pickup"; e.g. "bell" for lighting incense). */
    sound?: string;
  };
  /** Written to the journal the first time the close-up is opened ("✎ Đã ghi vào sổ · …"). */
  logKey?: TextKey;
  /** What the "✎ Đã ghi vào sổ · …" line calls it, when the journal entry is too long. */
  logLabelKey?: TextKey;
}

export interface DocumentDef {
  style?: "letter" | "book" | "page";
  titleKey?: TextKey;
  bodyKeys: TextKey[];
  signatureKey?: TextKey;
  accentKeys?: TextKey[]; // paragraphs drawn in red ink
}

export interface HintLadder { levels: TextKey[]; free?: boolean } // free: where-to-go signposts cost nothing

export interface DialogueChoice {
  text: TextKey;
  actions: Action[];
  requires?: Cond;
}
export interface DialogueLine {
  speaker?: TextKey;
  text: TextKey;
  portrait?: string;
  fx?: "shake" | "flicker";
  choices?: DialogueChoice[];
  /** With choices: the player has this long to pick; otherwise timeoutActions run. */
  timeoutMs?: number;
  timeoutActions?: Action[];
}

export interface Hotspot {
  id: string;
  x: number;
  y: number;
  labelKey: TextKey;
  hintKey?: TextKey;
  actions: Action[];
  /** Item-use handlers: what happens when the player clicks here holding that item. */
  use?: Record<string, Action[]>;
  requires?: Cond;
  once?: boolean;
  nav?: boolean; // an exit: ignores the held item and draws as a doorway
  subtle?: boolean; // hidden collectible: small, unlabeled until hovered
  /** What a click does, shown as a coloured tag: XEM / NHẶT / DÙNG ĐỒ (nav = ĐI). */
  kind?: "look" | "take" | "use";
  /** Later hover hints: the first whose `when` holds replaces hintKey ("Kẹt chặt" → "Đã bật ra"). */
  hintAlt?: { when: Cond; key: TextKey }[];
  /** The thing changed (the effigy has eyes now): while this holds and the player
   *  hasn't clicked it since, the ring lights up again and pulses once. */
  changedWhen?: Cond;
}

export interface SceneLayer {
  img: string;
  when?: Cond;
}

export interface SceneTimer {
  id: string;
  afterMs: number;
  requires?: Cond;
  actions: Action[];
}

export interface Scene {
  id: string;
  type?: "scene" | "letter" | "intertitle" | "inspect" | "flashback";
  bg?: string;
  /** Later states of the place: the first whose `when` holds replaces bg (the clock at 00:00). */
  bgAlt?: { when: Cond; bg: string }[];
  /** Transparent pictures the size of the background, drawn over it in order, each while
   *  its `when` holds (the red effigy's four places, the frame taken apart or standing). */
  layers?: SceneLayer[];
  /** Height in px of the dark band that seats the inventory bar (default 330). Shorter
   *  where the picture tells the story low in the frame (the red effigy fallen). */
  bottomScrim?: number;
  bgBlur?: number;
  bgFilter?: string; // CSS filter for the background (e.g. dusk art graded to night)
  dim?: number;
  titleKey?: TextKey;
  chapterNumeral?: string;
  chapterLabelKey?: TextKey;
  clockKey?: TextKey;
  /** Later readings of the clock: the first whose `when` holds replaces clockKey. */
  clockAlt?: { when: Cond; key: TextKey }[];
  ambientFx?: AmbientFx;
  /** The place's sound bed: a loop under content/assets/audio/ambient/. Left out, the
   *  bed playing carries on (an intertitle between two scenes); null is silence. */
  ambient?: string | null;
  onEnter?: Action[];
  hotspots?: Hotspot[];
  puzzles?: Record<string, AnyPuzzle>;
  hints?: Record<string, HintLadder>;
  /** Which hint the HUD incense button talks about: first entry whose `when` holds
   *  and whose `until` does not. Falls back to the first unsolved visible puzzle. */
  hintPlan?: { id: string; when?: Cond; until: Cond }[];
  timers?: SceneTimer[];
  // letter / intertitle / flashback bodies:
  bodyKey?: TextKey;
  bodyKeys?: TextKey[];
  signatureKey?: TextKey;
  accentKeys?: TextKey[]; // letter paragraphs drawn in red ink
  continueScene?: string;
}

export interface AmbientFx {
  lamp?: { x: number; y: number; radius?: number; color?: string };
  fog?: number; // 0..1 density
  dust?: number; // particle count
  vignette?: number; // 0..1
  tint?: string;
}

// ---- puzzles ----
export interface PuzzleBase {
  id: string;
  kind: string;
  titleKey: TextKey;
  promptKey?: TextKey;
  onSolve: Action[];
  onFail?: Action[];
  onWrong?: Action[]; // runs (without waiting) on each wrong attempt
  wrongKey?: TextKey; // feedback line for a wrong attempt
  /** Label of the check button on puzzles that have one (form, wheels). Default: "Xác nhận". */
  submitKey?: TextKey;
  backdrop?: string; // image behind the puzzle panel
  /** A reference card shown above the controls (a page of the almanac, the master's
   *  glossary): a title and its lines. */
  refTitleKey?: TextKey;
  refKeys?: TextKey[];
  /** Show a button that opens the chapter's almanac over the puzzle (needs the calendar). */
  almanac?: boolean;
}

export interface CodeLockPuzzle extends PuzzleBase {
  kind: "codelock";
  digits: number;
  groups?: { labelKey: TextKey; size: number }[]; // e.g. [{ngày,2},{tháng,2}]
  solution: string; // e.g. "0512"
  clues?: { titleKey: TextKey; bodyKey: TextKey; img?: string }[];
  /** Full-stage lock: the backdrop fills the stage and each wheel sits at x,y (1280×720)
   *  in the lock's own windows. Without it the lock is drawn in a panel. */
  stage?: { wheels: { x: number; y: number }[]; noteTitleKey?: TextKey; noteKey?: TextKey; warnKey?: TextKey };
}

export interface SequencePuzzle extends PuzzleBase {
  kind: "sequence";
  tiles: { id: string; labelKey: TextKey; img?: string; glyph?: string; carveKey?: TextKey }[];
  solution: string[]; // tile ids in correct order
  /** Said instead of wrongKey when the order is exactly the solution reversed (the
   *  tablets: right generations, sides swapped). */
  mirrorKey?: TextKey;
  /** Picked-order puzzles: said when the right tiles were chosen in the wrong order. */
  orderKey?: TextKey;
  /** Picked-order puzzles: a line for picking a tile that is a trap (the cabinet's 午). */
  trapKeys?: Record<string, TextKey>;
  slotsLabelKey?: TextKey;
  glyphOnly?: boolean; // draw only each tile's glyph (label is for screen readers)
  /** "swap": the tiles stand in a row in their current order; click two to swap them
   *  (tablets on an altar). Default "pick": click tiles in order into numbered slots. */
  layout?: "swap" | "pick";
  slotLabelKey?: TextKey; // swap layout: caption under each place, e.g. "Vị trí {n}"
}

export interface ChoosePuzzle extends PuzzleBase {
  kind: "choose";
  options: { id: string; labelKey: TextKey; img?: string }[];
  answer: string; // option id
  /** A line for picking a particular wrong option (the near-identical tags). */
  wrongKeys?: Record<string, TextKey>;
}

export interface MatchPuzzle extends PuzzleBase {
  kind: "match";
  /** glyph: drawn large before the label (a character circled on a scroll). */
  left: { id: string; labelKey: TextKey; glyph?: string }[];
  right: { id: string; labelKey: TextKey; swatch?: string }[];
  solution: Record<string, string>; // leftId -> rightId
  /** "slots": the left items stand as a row of slots (the circled characters); pick a
   *  slot, then a meaning from one shared pool below. Default: one row of choices per item. */
  layout?: "rows" | "slots";
}

export interface TuningPuzzle extends PuzzleBase {
  kind: "tuning";
  target: number; // 0..100
  tolerance: number;
  dialLabelKey?: TextKey;
}

export interface RevealPuzzle extends PuzzleBase {
  kind: "reveal";
  angleTarget: number; // 0..max
  tolerance: number;
  revealKey: TextKey; // text revealed at correct angle
  max?: number; // slider range (default 100); with unit "deg" a dial is drawn
  unit?: "deg";
  /** Commit mode: nothing sharpens as you get close and no degrees are shown; the
   *  player sets the dial and presses the button. A miss is a wrong attempt. */
  commit?: boolean;
  /** Minh's copied sketch of this angle, shown beside the dial to match by eye. */
  refAngle?: number;
  refCaptionKey?: TextKey;
  confirmKey?: TextKey;
  /** Full-stage version: the scene picture fills the stage, the player tilts the lamp
   *  drawn in it (a separate layer turning about the hand) and its beam is matched to
   *  the copied angle laid over the picture. Coordinates are stage px (1280×720). */
  stage?: RevealStage;
}
export interface RevealStage {
  bg: string; // the picture without the lamp (a clean plate under it)
  lamp: string; // the hand-and-lamp layer
  lampBox: [number, number, number, number]; // x, y, w, h of the layer on the stage
  pivot: [number, number]; // where the hand holds it: the layer turns about this point
  flame: [number, number]; // the flame, untilted: the beam starts here
  water?: [number, number, number, number]; // cx, cy, rx, ry: veiled until the lamp is right
  min: number; max: number; start: number; // the angle range (beam to the rim, degrees)
  /** On-screen direction of the rim line at the flame, degrees clockwise from rightward.
   *  The beam lies `angle` degrees anticlockwise from it. */
  rimDir: number;
  /** Lamp tilt (degrees, clockwise) at `min` and at `max`. */
  tilt: [number, number];
  howKey?: TextKey;
}

export interface IncensePuzzle extends PuzzleBase {
  kind: "incense";
  /** `zone` (stage px, an ellipse) and `tag` (where its name sits) place the bowl on
   *  the altar when the puzzle is drawn as the altar itself (`altar`). */
  bowls: { id: string; labelKey: TextKey; subKey?: TextKey; zone?: { x: number; y: number; w: number; h: number }; tag?: { x: number; y: number } }[];
  maxSticks: number;
  answer: { bowl: string; count: number };
  /** Drawn as the altar: the sticks are dragged (or, by keyboard, pressed) into the
   *  bowls, then lit. The card on the side quotes what grandma wrote. */
  altar?: {
    placeKey?: TextKey;
    quoteLabelKey: TextKey;
    quoteKey: TextKey;
    ruleKey: TextKey;
    trayKey: TextKey;
    /** The picture dragged from the tray. */
    stickImg: string;
  };
}

export interface CounterPuzzle extends PuzzleBase {
  kind: "counter";
  digits: number;
  solution: number;
  coverKey?: TextKey; // what is written on the tape cover
  stops: { value: number; lineKeys: TextKey[] }[]; // other positions that play something
  /** Drawn as the radio itself: the deck's picture fills the stage, its piano keys
   *  play, wind and stop the tape, and what plays runs as subtitles. */
  deck?: TapeDeck;
}

/** One line on a tape. A word starting with "*" is stressed (drawn larger and lit);
 *  a text of the form "Bà: …" names its speaker before the colon. */
export interface TapeLine {
  text: TextKey;
  speaker?: TextKey;
  /** Pinned as a slip from Minh's notebook once the line has played. */
  noteKey?: TextKey;
  /** The lamp dips and the words shake while it plays (off with softer scares). */
  scary?: boolean;
}

/** The full-stage tape deck. Coordinates are stage px (1280×720) over `art`.
 *  Tape positions are absolute (0 = the head of the tape); the counter shows the
 *  position less the reading it was last reset at, so the stops and the solution
 *  (Grandma's numbers, written with the counter zeroed at the head) only match the
 *  counter once it has been reset there. */
export interface TapeDeck {
  art: string;
  placeKey?: TextKey;
  /** Grandma's handwriting on the cassette label: who it is for, and the marks. */
  labelKey: TextKey;
  marksKey: TextKey;
  /** Minh's line on opening, and on pressing record or eject (before / after the end). */
  introKey?: TextKey;
  recKey?: TextKey;
  ejectKey?: TextKey;
  ejectDoneKey?: TextKey;
  /** Minh at the head of the tape: plain, and the first time while the counter is off. */
  headKey?: TextKey;
  headHintKey?: TextKey;
  tailKey?: TextKey;
  /** Minh on resetting the counter. */
  resetKey?: TextKey;
  /** After a stop plays while the counter is off: {n} is what the counter read at
   *  its start, {at} the number Grandma wrote. */
  mismatchKey?: TextKey;
  /** What plays at the solution; when it ends the puzzle is solved. */
  solveLines: TapeLine[];
  /** A stop's line that pins a slip from Minh's notebook once it has played. */
  notes?: { lineKey: TextKey; noteKey: TextKey }[];
  /** Where the tape sits when the deck opens; the counter reads 000 there. */
  start: number;
  /** The tape's tail (absolute). */
  end: number;
  /** PLAY anywhere from a stretch's start to this many counts past it plays the
   *  stretch: the deck winds back to its start first. */
  catchWithin: number;
  /** Blank tape plays through fast (ms a count), except the last `leadIn` counts
   *  before a stretch, which play at `playMs`: a breath of hiss before the voice. */
  blankMs: number;
  leadIn: number;
  /** Winding chirps with a voice this far before and after a recorded stretch. */
  zoneBefore: number;
  zoneAfter: number;
  /** Pacing, ms: one count while winding, one count while playing, one word on the
   *  tape (and on the line that should not be there), the pause after a line, one
   *  word of Minh's, how long a line of Minh's stays, how long the lamp stays dipped. */
  scanMs: number;
  playMs: number;
  wordMs: number;
  scaryWordMs: number;
  linePauseMs: number;
  sayWordMs: number;
  sayMs: number;
  scareMs: number;
  /** Where the pieces sit on the art: the first key and the gaps to the next five,
   *  the counter drums and its reset button, the reel hubs, the label, the cones. */
  keys: { x: number; y: number };
  keyGap: number[];
  counter: { x: number; y: number };
  reset: { x: number; y: number; w: number; h: number };
  reels: { x: number; y: number }[];
  label: { x: number; y: number; w: number };
  cones: { x: number; y: number; d: number }[];
}

export interface WheelsPuzzle extends PuzzleBase {
  kind: "wheels";
  columns: { labelKey: TextKey; options: TextKey[]; start?: number }[];
  solution: number[];
}

export interface RotatePuzzle extends PuzzleBase {
  kind: "rotate";
  pieces: { id: string; shape?: "head" | "body" | "arms" | "legs"; textKeys?: TextKey[]; start: number }[];
  solution: number[]; // quarter turns per piece
  showTarget?: boolean; // draw the target silhouette (the shadow on the wall), as one standing figure
  markCorrect?: boolean; // gold edge on pieces already right
}

export interface AlmanacPuzzle extends PuzzleBase {
  kind: "almanac"; // a lookup tool, never "solved"
  yearMin: number;
  yearMax: number;
  startYear?: number; // the page it opens on
  startMonth?: number;
}

export interface FormField {
  id: string;
  labelKey: TextKey;
  answer: string;
  accept?: string[]; // other spellings that also count (e.g. "Giờ Tý", "Rat")
  placeholderKey?: TextKey;
  /** "dm": a day/month date; any separator and leading zeros count ("13/6", "13-06"). */
  format?: "dm";
}
export interface FormPuzzle extends PuzzleBase {
  kind: "form";
  fields: FormField[];
  /** Each field is checked on its own: a right one locks (gold) and the line says how
   *  many are still wrong, never which value they should be. */
  perField?: boolean;
}

/** Praying and casting two coins (xin quẻ). The prayer is built from one option per row;
 *  each cast tells the player what kind of wrong it was. */
export interface DivinationPuzzle extends PuzzleBase {
  kind: "divination";
  rows: { id: string; labelKey: TextKey; options: { id: string; labelKey: TextKey }[] }[];
  answer: Record<string, string>; // row id -> option id
  /** The row whose mistake the god refuses outright (quẻ Âm); others make it laugh (Tiếu). */
  refuseRow: string;
  casts: number; // Thánh results needed in a row
  img?: string; // the tray with the coins
  amKey: TextKey; // two face down
  tieuKey: TextKey; // two face up
  thanhKey: TextKey; // one of each, said with {n} {of}
  pickKey?: TextKey; // not every row chosen yet
  castLabelKey: TextKey; // "Lần {n}"
}

export interface AssemblePuzzle extends PuzzleBase {
  kind: "assemble";
  pieces: { id: string; labelKey: TextKey }[];
  solution: string[]; // order of connection
}

/** Sweep a flashlight over a dark picture and find the spots that matter. Every spot
 *  is a button (so the keyboard can reach it and the beam follows focus); the decoys
 *  answer with a line and cost nothing. Coordinates are % of the picture. */
export interface SearchPuzzle extends PuzzleBase {
  kind: "search";
  img: string;
  spots: { id: string; x: number; y: number; r: number; labelKey: TextKey; foundKey: TextKey; target?: boolean;
    /** Shown instead of foundKey, with a sting, the first time (not under reduce-scare). */
    scareKey?: TextKey }[];
  /** Wet footprints drawn over the picture, hidden like everything else: [x, y, angle°] in %. */
  prints?: [number, number, number][];
  /** Beam radius, % of the picture width (default 11). */
  beam?: number;
  countKey: TextKey; // "{n} / {of}"
}

export type AnyPuzzle =
  | CodeLockPuzzle
  | SequencePuzzle
  | ChoosePuzzle
  | MatchPuzzle
  | TuningPuzzle
  | RevealPuzzle
  | FormPuzzle
  | AssemblePuzzle
  | IncensePuzzle
  | CounterPuzzle
  | WheelsPuzzle
  | RotatePuzzle
  | AlmanacPuzzle
  | DivinationPuzzle
  | SearchPuzzle;
