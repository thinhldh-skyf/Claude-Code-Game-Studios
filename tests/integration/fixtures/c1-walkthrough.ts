// Chapter 1 answers, written down once as the design intends them (GDD rev 20 +
// round-6 fixes). The playthrough test solves each puzzle with these, through the
// UI, so a content change that moves an answer — or an engine change that stops
// a puzzle accepting the right one — turns the test red.

export const C1 = {
  /** Gate lock: 24/4/1985 is the 5th day of the 3rd lunar month. */
  gateCode: "0503",
  /** Tablets, left to right as the viewer stands. */
  tabletsStart: ["duc", "khang", "lua", "gai", "loc"],
  tablets: ["lua", "gai", "khang", "loc", "duc"],
  tabletsMirror: ["duc", "loc", "khang", "gai", "lua"],
  /** Incense: the bowl before Grandpa's photo, three sticks. */
  incense: { bowl: "right", bowlKey: "c1.incense.right", sticks: 3 },
  /** Frame: quarter turns each piece needs from its start (arms, legs, head, body). */
  frameClicks: [1, 2, 2, 3],
  /** Paper colours for Minh (Quý Sửu, Tang Đố Mộc). */
  paper: { "c1.paper.hat": "c1.roll.thuy", "c1.paper.robe": "c1.roll.moc", "c1.paper.sash": "c1.roll.hoa" },
  /** Tape counter for part 3. */
  tape: 214,
  /** Cabinet: zodiac of everyone still named in the register, eldest first. */
  cabinet: ["戌", "寅", "子", "申", "丑"],
  cabinetTrap: "午",
  /** Joined page: quarter turns for the top and bottom halves. */
  pageClicks: [3, 2],
  /** Well: arrow-key presses that tilt the lamp from 168° to the sill's 120°. */
  wellPresses: 24,
  /**
   * Petition, from the wheel starts: keys per column (Up = forward). Name, stem,
   * branch, element, date (typed), hour.
   */
  petition: [
    { keys: ["ArrowUp"] },
    { keys: ["ArrowDown"] },
    { keys: ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown"] },
    { keys: ["ArrowUp"] },
    { type: "12" },
    { keys: ["ArrowUp"] },
  ] as { keys?: string[]; type?: string }[],
};
