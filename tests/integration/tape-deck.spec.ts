// Grandma's tape (Ch.I, UI canvas "C1TapeDeck", reworked 6/12): the radio fills the
// stage, its painted keys go down when pressed, REWIND and FAST-FORWARD wind while held,
// the tape opens mid-way with the counter at 000 so grandma's numbers only line up once
// it is rewound to the head and reset, what plays runs word by word in the game's
// dialogue box, the step count pins a note, and the message at 214 ends the puzzle.
// Also the rain jar close-up's art. Screenshots are kept as evidence.
// Screenshots go to web/test-results/evidence/tape-deck/ (npm run test:evidence writes
// them to production/qa/evidence/tape-deck/ instead).
//
// Run: cd web && npm run test:e2e -- tape-deck
import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const vi: Record<string, string> = JSON.parse(readFileSync(resolve(process.cwd(), "../content/i18n/vi.json"), "utf8"));
const t = (key: string): string => vi[key] ?? key;
const plain = (s: string) => s.replace(/(^|\s)\*(?=\S)/g, "$1").replace(/^[^:]{1,16}:\s+/, "");
const EVIDENCE = resolve(process.cwd(), process.env.HN_EVIDENCE === "1" ? "../production/qa/evidence/tape-deck" : "test-results/evidence/tape-deck");
async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: `${EVIDENCE}/${name}.png` });
}

/** A new game, then the cassette puzzle opened straight from the room. */
async function openDeck(page: Page): Promise<void> {
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).click();
  // Under load the room may still be settling when the puzzle is asked for, so ask
  // again until the deck is up.
  await expect.poll(async () => {
    if (await deck(page).count()) return true;
    await page.evaluate(async () => {
      const g = (window as unknown as { __hn: Record<string, any> }).__hn;
      if (g.state.scene !== "room") { void g.enterScene("room", true); await new Promise((r) => setTimeout(r, 300)); }
      document.querySelectorAll("#ui-layer > .dlg-layer, #ui-layer > .tip").forEach((n) => n.remove());
      g.running = 0; const root = document.querySelector<HTMLElement>(".scene-root"); if (root) root.inert = false;
      void g.puzzleById("cassette");
      await new Promise((r) => setTimeout(r, 400));
    });
    return (await deck(page).count()) > 0;
  }, { timeout: 15_000 }).toBe(true);
  await expect(deck(page)).toBeVisible();
  await page.evaluate(async () => { await document.fonts.ready; });
}
const deck = (page: Page) => page.locator("#ui-layer > .deckstage");
const key = (page: Page, k: string) => deck(page).locator(`.dk-key[data-key="${k}"]`);
const box = (page: Page) => deck(page).locator(".dk-box");
const counter = async (page: Page) => Number(await deck(page).getAttribute("data-counter"));
const pos = async (page: Page) => Number(await deck(page).getAttribute("data-pos"));
const words = (key: string, n: number) => plain(t(key)).split(" ").slice(0, n).join(" ");
/** Holds a winding key with the mouse until `done` holds, then lets go. */
async function hold(page: Page, k: "ff" | "rew", done: () => Promise<boolean>): Promise<void> {
  await key(page, k).hover();
  await page.mouse.down();
  await expect.poll(done, { timeout: 30_000, intervals: [20] }).toBe(true);
  await page.mouse.up();
}
/** Rewinds to the head and resets the counter there, as grandma's numbers need. */
async function zeroAtHead(page: Page): Promise<void> {
  await hold(page, "rew", async () => (await pos(page)) === 0);
  await deck(page).locator(".dk-reset").click();
  await expect(deck(page)).toHaveAttribute("data-counter", "0");
}

test("the deck opens mid-tape with the counter at 000, grandma's label and Minh's first line", async ({ page }) => {
  await openDeck(page);
  await expect(deck(page)).toHaveAttribute("data-counter", "0");
  expect(await pos(page)).toBeGreaterThan(0); // not at the head: the counter is off
  await expect(deck(page).locator(".dk-for")).toHaveText(t("c1.tape.label"));
  await expect(deck(page).locator(".dk-marks")).toHaveText(t("c1.tape.marks"));
  await expect(box(page).locator(".np")).toHaveText(t("sp.minh"));
  await expect(box(page).locator(".dk-line")).toContainText(words("c1.tape.intro", 4), { timeout: 5_000 });
  await expect(deck(page).locator(".dk-key")).toHaveCount(6);
  await expect(key(page, "ff")).toHaveAttribute("aria-label", t("puzzle.deck.ff"));
  await key(page, "rew").hover();
  await expect(key(page, "rew").locator(".dk-tt")).toHaveText(t("puzzle.deck.tip.rew"));
  await page.waitForTimeout(1200);
  await shot(page, "01-deck-opened");
});

test("fast-forward winds only while held, the key stays down, and a tap nudges one count", async ({ page }) => {
  await openDeck(page);
  await key(page, "ff").hover();
  await page.mouse.down();
  await expect(key(page, "ff")).toHaveClass(/\bdown\b/);
  await expect(key(page, "ff")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => counter(page), { timeout: 10_000, intervals: [20] }).toBeGreaterThanOrEqual(15);
  await expect(deck(page).locator(".dk-reel.on.fast")).toHaveCount(2);
  await shot(page, "02-fast-forward-held");
  await page.mouse.up();
  await expect(deck(page)).toHaveAttribute("data-mode", "stop");
  await expect(key(page, "stop")).not.toHaveClass(/\bdown\b/); // stopped, no key stays down
  await expect(key(page, "ff")).toHaveAttribute("aria-pressed", "false");
  await expect(key(page, "ff")).not.toHaveClass(/\bdown\b/);
  const stopped = await counter(page);
  await page.waitForTimeout(300);
  expect(await counter(page)).toBe(stopped); // let go: the tape stays put
  await key(page, "ff").click();
  await expect.poll(() => counter(page)).toBe(stopped + 1);
  // Enter held on the key winds too, and stops when it is let go
  await key(page, "ff").focus();
  await page.keyboard.down("Enter");
  await expect.poll(() => counter(page), { timeout: 5_000, intervals: [20] }).toBeGreaterThanOrEqual(stopped + 6);
  await page.keyboard.up("Enter");
  await expect(deck(page)).toHaveAttribute("data-mode", "stop");
});

test("record and eject only get a line from Minh", async ({ page }) => {
  await openDeck(page);
  await key(page, "rec").click();
  await expect(box(page).locator(".dk-line")).toContainText(words("c1.tape.rec", 3), { timeout: 5_000 });
  await key(page, "eject").click();
  await expect(box(page).locator(".dk-line")).toContainText(words("c1.tape.eject", 3), { timeout: 5_000 });
  await expect(deck(page)).toHaveAttribute("data-counter", "0");
});

test("rewound to the head, Minh says the counter must go to 000, the reset glows, and resetting zeroes it", async ({ page }) => {
  test.setTimeout(60_000);
  await openDeck(page);
  await hold(page, "rew", async () => (await pos(page)) === 0);
  await expect(deck(page)).toHaveAttribute("data-mode", "stop");
  expect(await counter(page)).toBeGreaterThan(0); // the head reads below zero: 9xx
  await expect(box(page).locator(".dk-line")).toContainText(words("c1.tape.head_hint", 8), { timeout: 5_000 });
  await expect(deck(page).locator(".dk-reset.glow")).toHaveCount(1);
  await page.waitForTimeout(600);
  await shot(page, "03-head-reset-glows");
  await deck(page).locator(".dk-reset").click();
  await expect(deck(page)).toHaveAttribute("data-counter", "0");
  await expect(deck(page).locator(".dk-reset.glow")).toHaveCount(0);
  await expect(box(page).locator(".dk-line")).toContainText(plain(t("c1.tape.reset")), { timeout: 5_000 });
  await page.waitForTimeout(400);
  await shot(page, "04-counter-reset");
});

test("part 1 at the head is grandma singing chèo, under the tape's own name plate", async ({ page }) => {
  test.setTimeout(60_000);
  await openDeck(page);
  await zeroAtHead(page);
  await key(page, "play").click();
  await expect(key(page, "play")).toHaveClass(/\bdown\b/);
  await expect(box(page)).toHaveAttribute("data-tag", "tape", { timeout: 10_000 });
  await expect(box(page).locator(".np")).toHaveText(t("puzzle.deck.tape"));
  await expect(box(page).locator(".dk-line")).toContainText(words("c1.tape.s1.sing", 3), { timeout: 10_000 });
  await page.waitForTimeout(1800);
  await shot(page, "05-part1-singing");
});

test("part 2 heard with the counter off: stressed words, the step-count note, then Minh sees the counter is off", async ({ page }) => {
  test.setTimeout(120_000);
  await openDeck(page);
  const start = await pos(page);
  await hold(page, "ff", async () => (await pos(page)) >= 103);
  await key(page, "play").click();
  await expect(box(page).locator(".np")).toHaveText(t("puzzle.deck.on_tape").replace("{who}", t("sp.ba")), { timeout: 15_000 });
  await expect(box(page)).toHaveAttribute("data-tag", "voice");
  await expect(box(page).locator(".dk-line .dk-w.key")).not.toHaveCount(0, { timeout: 30_000 }); // "hai trăm mười bốn bước"
  await page.waitForTimeout(1500);
  await shot(page, "06-part2-stressed-words");
  await expect(deck(page).locator(".dk-slip")).toContainText(t("c1.tape.note214"), { timeout: 20_000 });
  await page.waitForTimeout(800);
  await shot(page, "07-note-pinned");
  const off = String(107 - start).padStart(3, "0");
  await expect(box(page).locator(".np")).toHaveText(t("sp.minh"), { timeout: 30_000 });
  await expect(box(page).locator(".dk-line")).toContainText(off, { timeout: 10_000 });
  await page.waitForTimeout(2500);
  await shot(page, "08-counter-off");
});

test("with the counter reset at the head, 214 plays the message, the lamp dips on the scary line, and the puzzle is solved", async ({ page }) => {
  test.setTimeout(150_000);
  await openDeck(page);
  await zeroAtHead(page);
  // hold to well short of it (a busy machine lets go late), then tap a count at a time
  await hold(page, "ff", async () => (await counter(page)) >= 195);
  while ((await counter(page)) < 210) { const n = await counter(page); await key(page, "ff").click(); await expect.poll(() => counter(page)).toBe(n + 1); }
  expect(await counter(page)).toBeLessThanOrEqual(214);
  await key(page, "play").click();
  await expect(box(page).locator(".dk-line.scary")).toBeVisible({ timeout: 60_000 });
  await expect(deck(page).locator(".dk-dim.on")).toHaveCount(1);
  await page.waitForTimeout(1200);
  await shot(page, "09-scary-line");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __hn: { state: { solved: Set<string> } } }).__hn.state.solved.has("cassette")), { timeout: 30_000 }).toBe(true);
  await expect(deck(page)).toHaveCount(0);
});

const coneScale = (page: Page) => deck(page).locator(".dk-cone").first().evaluate((c) => Number(/scale\(([\d.]+)\)/.exec((c as HTMLElement).style.transform)?.[1] ?? 1));

test("play pressed partway into part 2 winds back to its start and plays it from there", async ({ page }) => {
  test.setTimeout(60_000);
  await openDeck(page);
  await hold(page, "ff", async () => (await pos(page)) >= 118);
  await key(page, "play").click();
  await expect(deck(page)).toHaveAttribute("data-seek", "107");
  await expect(deck(page).locator(".dk-reel.on.fast.rev")).toHaveCount(2); // the reels wind back
  await shot(page, "12-play-inside-winds-back");
  await expect.poll(() => pos(page), { timeout: 5_000 }).toBe(107);
  await expect(box(page)).toHaveAttribute("data-tag", "voice", { timeout: 5_000 });
  await expect(box(page).locator(".dk-line")).toContainText(words("c1.tape.s2.1", 2), { timeout: 5_000 });
});

test("blank tape plays through fast, then slows to a breath of hiss before the voice", async ({ page }) => {
  test.setTimeout(60_000);
  await openDeck(page);
  await hold(page, "ff", async () => (await pos(page)) >= 140);
  const from = await pos(page);
  await key(page, "play").click();
  await page.waitForTimeout(2_000);
  expect(await pos(page) - from).toBeGreaterThanOrEqual(12); // at speaking pace it would be ~2
  // it reaches the message without minutes of silence
  await expect(box(page)).toHaveAttribute("data-tag", "voice", { timeout: 15_000 });
  expect(await pos(page)).toBeGreaterThanOrEqual(214);
});

test("winding past a voice shakes the speaker cones, and blank tape barely moves them", async ({ page }) => {
  await openDeck(page);
  await key(page, "ff").hover();
  await page.mouse.down();
  let blank = 1;
  await expect.poll(async () => { const p = await pos(page); if (p < 100) blank = Math.max(blank, await coneScale(page)); return p >= 100; }, { timeout: 10_000, intervals: [20] }).toBe(true);
  let seen = 1;
  await expect.poll(async () => { seen = Math.max(seen, await coneScale(page)); return seen; }, { timeout: 3_000, intervals: [20] }).toBeGreaterThan(1.03);
  await shot(page, "13-cones-shake-near-voice");
  await page.mouse.up();
  expect(blank).toBeLessThan(1.01);
});

test("at phone size the deck fits and its dialogue box stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openDeck(page);
  await expect(box(page)).toBeVisible();
  const b = await box(page).boundingBox();
  expect(b!.y + b!.height).toBeLessThanOrEqual(391);
  expect(b!.x).toBeGreaterThanOrEqual(0);
  await page.waitForTimeout(1200);
  await shot(page, "10-deck-phone");
});

test("the rain jar close-up shows the new art with the wet handprints", async ({ page }) => {
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).click();
  await page.evaluate(async () => {
    const g = (window as unknown as { __hn: Record<string, any> }).__hn;
    void g.enterScene("yard", true); await new Promise((r) => setTimeout(r, 300));
    document.querySelectorAll("#ui-layer > .dlg-layer, #ui-layer > .tip").forEach((n) => n.remove());
    g.running = 0;
    void g.runChain([{ op: "closeup", id: "jar" }]);
  });
  const card = page.locator(".closeup");
  await expect(card).toBeVisible();
  await expect(card.locator('img[src*="cc/jar.jpg"], [style*="cc/jar.jpg"]').first()).toBeAttached();
  await expect(card).toContainText(t("c1.cc.jar.n1"));
  await page.waitForTimeout(900);
  await shot(page, "11-cc-jar");
});
