// Grandma's tape (Ch.I, UI canvas "C1TapeDeck"): the radio fills the stage, its piano
// keys play and wind the tape, the counter turns, what plays runs as subtitles, the
// step count pins a note, and the message at the solution ends the puzzle. Also the
// rain jar close-up's new art. Screenshots are kept as evidence.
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
  await page.evaluate(async () => {
    const g = (window as unknown as { __hn: Record<string, any> }).__hn;
    void g.enterScene("room", true); await new Promise((r) => setTimeout(r, 300));
    document.querySelectorAll("#ui-layer > .dlg-layer, #ui-layer > .tip").forEach((n) => n.remove());
    g.running = 0; const root = document.querySelector<HTMLElement>(".scene-root"); if (root) root.inert = false;
    void g.puzzleById("cassette");
  });
  await expect(deck(page)).toBeVisible();
  await page.evaluate(async () => { await document.fonts.ready; });
}
const deck = (page: Page) => page.locator("#ui-layer > .deckstage");
const key = (page: Page, k: string) => deck(page).locator(`.dk-key[data-key="${k}"]`);
const counter = async (page: Page) => Number(await deck(page).getAttribute("data-counter"));
/** Fast-forward until the counter reaches `at`, then stop. */
async function windTo(page: Page, at: number): Promise<void> {
  await key(page, "ff").click();
  await expect.poll(() => counter(page), { timeout: 30_000, intervals: [20] }).toBeGreaterThanOrEqual(at);
  await key(page, "stop").click();
}

test("the deck opens on the radio with grandma's label, Minh's first line and the counter at 000", async ({ page }) => {
  await openDeck(page);
  await expect(deck(page)).toHaveAttribute("data-counter", "0");
  await expect(deck(page).locator(".dk-for")).toHaveText(t("c1.tape.label"));
  await expect(deck(page).locator(".dk-line")).toContainText(t("c1.tape.intro").split(" ")[0]);
  await expect(deck(page).locator(".dk-key")).toHaveCount(6);
  await page.waitForTimeout(1200);
  await shot(page, "01-deck-opened");
});

test("fast-forward turns the counter and the reels, and leaks garbled words near a recording", async ({ page }) => {
  await openDeck(page);
  await key(page, "ff").click();
  await expect(key(page, "ff")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => counter(page), { timeout: 20_000, intervals: [20] }).toBeGreaterThanOrEqual(104);
  await expect(deck(page).locator(".dk-reel.on.fast")).toHaveCount(2);
  await expect(deck(page).locator(".dk-garble")).toHaveCount(1);
  await shot(page, "02-fast-forward-garble");
  await key(page, "stop").click();
  await expect(key(page, "ff")).toHaveAttribute("aria-pressed", "false");
});

test("record and eject only get a line from Minh", async ({ page }) => {
  await openDeck(page);
  await key(page, "rec").click();
  await expect(deck(page).locator(".dk-line")).toContainText(plain(t("c1.tape.rec")).split(" ").slice(0, 3).join(" "));
  await key(page, "eject").click();
  await expect(deck(page).locator(".dk-line")).toContainText(plain(t("c1.tape.eject")).split(" ")[0]);
  await expect(deck(page)).toHaveAttribute("data-counter", "0");
});

test("part 1 at 000 is grandma singing chèo, shown as a sound with no speaker", async ({ page }) => {
  await openDeck(page);
  await key(page, "play").click();
  await expect(deck(page).locator(".dk-line.nar")).toBeVisible({ timeout: 10_000 });
  await expect(deck(page).locator(".dk-who")).toHaveText("");
  await expect(deck(page).locator(".dk-line")).toContainText(t("c1.tape.s1.sing").split(" ").slice(0, 3).join(" "), { timeout: 10_000 });
  await page.waitForTimeout(1800);
  await shot(page, "03a-part1-singing");
});

test("part 2 plays word by word and the step count pins a note and pencils 214 on the label", async ({ page }) => {
  test.setTimeout(90_000);
  await openDeck(page);
  await windTo(page, 101);
  await key(page, "play").click();
  await expect(deck(page).locator(".dk-who")).toHaveText(t("sp.ba"), { timeout: 15_000 });
  await expect(deck(page).locator(".dk-line .dk-w.key")).not.toHaveCount(0, { timeout: 30_000 }); // "hai trăm mười bốn bước"
  await page.waitForTimeout(1500);
  await shot(page, "03-part2-stressed-words");
  await expect(deck(page).locator(".dk-slip")).toContainText(t("c1.tape.note214"), { timeout: 20_000 });
  await expect(deck(page).locator(".dk-found")).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, "04-note-pinned");
});

test("the message at 214 plays out, the lamp dips on the scary line, and the puzzle is solved", async ({ page }) => {
  test.setTimeout(120_000);
  await openDeck(page);
  await windTo(page, 208);
  await key(page, "play").click();
  await expect(deck(page).locator(".dk-line.scary")).toBeVisible({ timeout: 60_000 });
  await expect(deck(page).locator(".dk-dim.on")).toHaveCount(1);
  await page.waitForTimeout(1200);
  await shot(page, "05-scary-line");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __hn: { state: { solved: Set<string> } } }).__hn.state.solved.has("cassette")), { timeout: 30_000 }).toBe(true);
  await expect(deck(page)).toHaveCount(0);
});

test("at phone size the deck fits and its subtitles stay on screen", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openDeck(page);
  const box = await deck(page).locator(".dk-subs").boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(391);
  await page.waitForTimeout(1200);
  await shot(page, "06-deck-phone");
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
  await shot(page, "07-cc-jar");
});
