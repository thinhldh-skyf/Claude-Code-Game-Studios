// Grandma's letter and the incense on the altar (Ch.I, UI canvas "Letter" and
// "C1Incense", reworked 6/12). The letter close-up shows the photographed letter with
// the new notes and Minh's line, says it logged "3 dặn dò của bà", and turns over to the
// envelope. The incense puzzle is drawn as the altar: sticks are dragged (or, by
// keyboard, pressed) into the bowls, and only three in the bowl before Grandpa's photo
// light right. Screenshots are kept as evidence.
// Screenshots go to web/test-results/evidence/letter-incense/ (npm run test:evidence
// writes them to production/qa/evidence/letter-incense/ instead).
//
// Run: cd web && npm run test:e2e -- letter-incense
import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { C1 } from "./fixtures/c1-walkthrough";

const vi: Record<string, string> = JSON.parse(readFileSync(resolve(process.cwd(), "../content/i18n/vi.json"), "utf8"));
const t = (key: string, vars: Record<string, string | number> = {}): string =>
  Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), vi[key] ?? key);
const EVIDENCE = resolve(process.cwd(), process.env.HN_EVIDENCE === "1" ? "../production/qa/evidence/letter-incense" : "test-results/evidence/letter-incense");
async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: `${EVIDENCE}/${name}.png` });
}

/** A new game, then `scene` entered with nothing in the way. */
async function newGameIn(page: Page, scene: string): Promise<void> {
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).click();
  await page.evaluate(async (sc) => {
    const g = (window as unknown as { __hn: Record<string, any> }).__hn;
    void g.enterScene(sc, true); await new Promise((r) => setTimeout(r, 300));
    document.querySelectorAll("#ui-layer > .dlg-layer, #ui-layer > .tip").forEach((n) => n.remove());
    g.running = 0; const root = document.querySelector<HTMLElement>(".scene-root"); if (root) root.inert = false;
  }, scene);
}
/** Opens a puzzle by id, asking again if the scene was still settling. */
async function openPuzzle(page: Page, id: string, sel: string): Promise<void> {
  await expect.poll(async () => {
    if (await page.locator(sel).count()) return true;
    await page.evaluate(async (pz) => {
      const g = (window as unknown as { __hn: Record<string, any> }).__hn;
      g.running = 0; void g.puzzleById(pz); await new Promise((r) => setTimeout(r, 400));
    }, id);
    return (await page.locator(sel).count()) > 0;
  }, { timeout: 15_000 }).toBe(true);
  await page.evaluate(async () => { await document.fonts.ready; });
}

const card = (page: Page) => page.locator(".closeup");

test("the letter close-up shows grandma's handwritten page, the three notes, and logs her 3 instructions", async ({ page }) => {
  await newGameIn(page, "altar");
  await page.evaluate(() => { void (window as unknown as { __hn: Record<string, any> }).__hn.runChain([{ op: "closeup", id: "letter" }]); });
  await expect(card(page)).toBeVisible();
  const img = card(page).locator('img[src*="cc/letter.jpg"]');
  await expect(img).toBeVisible();
  // the handwriting is a picture: its alt carries the whole letter for screen readers
  await expect(img).toHaveAttribute("alt", new RegExp(t("c1.letter.p3").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  for (const k of ["c1.cc.letter.n1", "c1.cc.letter.n2", "c1.cc.letter.n3", "c1.cc.letter.say"]) await expect(card(page)).toContainText(t(k));
  await expect(card(page).locator(".cc-logged")).toContainText(t("c1.cc.letter.logged"));
  await expect(card(page).getByRole("button", { exact: true, name: t("c1.cc.letter.flip") })).toBeVisible();
  await img.evaluate((i: HTMLImageElement) => i.decode());
  await page.waitForTimeout(700);
  await shot(page, "01-letter");
  await card(page).getByRole("button", { exact: true, name: t("c1.cc.letter.flip") }).click();
  await expect(card(page)).toContainText(t("c1.cc.letter.b2"));
  await page.waitForTimeout(500);
  await shot(page, "02-letter-envelope");
});

const altar = (page: Page) => page.locator("#ui-layer > .altarstage");
const ring = (page: Page, b: string) => altar(page).locator(`.al-ring[data-bowl="${b}"]`);
const planted = async (page: Page): Promise<Record<string, number>> => JSON.parse((await altar(page).getAttribute("data-planted")) ?? "{}");
const isSolved = (page: Page) => page.evaluate(() => (window as unknown as { __hn: { state: { solved: Set<string> } } }).__hn.state.solved.has("incense"));

/** Drags the incense from the tray and lets go over a bowl. */
async function dragInto(page: Page, b: string): Promise<void> {
  const from = (await altar(page).locator(".al-slot").boundingBox())!;
  const to = (await ring(page, b).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await expect(ring(page, b)).toHaveClass(/\bover\b/);
  await page.mouse.up();
}

test("the altar shows its three bowls with their names, grandma's words, and the incense in the tray", async ({ page }) => {
  await newGameIn(page, "altar");
  await openPuzzle(page, "incense", "#ui-layer > .altarstage");
  await expect(altar(page).locator(".al-ring")).toHaveCount(3);
  for (const k of ["c1.incense.left", "c1.incense.middle_sub", "c1.incense.right_sub", "c1.incense.quote", "c1.incense.rule", "puzzle.incense.tray"]) {
    await expect(altar(page)).toContainText(t(k));
  }
  await expect(altar(page)).toContainText(t("puzzle.incense.planted", { n: 0, need: C1.incense.sticks }));
  await expect(altar(page).getByRole("button", { exact: true, name: t("puzzle.incense.light") })).toBeDisabled();
  await page.waitForTimeout(700);
  await shot(page, "03-altar");
});

test("a stick dragged into the bowl lands there; two in the wrong bowl light wrong and are pulled out", async ({ page }) => {
  await newGameIn(page, "altar");
  await openPuzzle(page, "incense", "#ui-layer > .altarstage");
  await dragInto(page, C1.incense.bowl);
  expect((await planted(page))[C1.incense.bowl]).toBe(1);
  await expect(ring(page, C1.incense.bowl).locator("xpath=preceding-sibling::div[contains(@class,'al-sticks')][1]").locator(".al-stick")).toHaveCount(1);
  await page.getByRole("button", { exact: true, name: t("puzzle.incense.pull") }).click();
  // drag held over the bowl, kept as evidence before letting go
  const from = (await altar(page).locator(".al-slot").boundingBox())!;
  const to = (await ring(page, C1.incense.bowl).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await expect(altar(page).locator(".al-ghost")).toBeVisible();
  await shot(page, "04-dragging-over-bowl");
  await page.mouse.up();
  await page.getByRole("button", { exact: true, name: t("puzzle.incense.pull") }).click();

  await ring(page, "middle").click();
  await ring(page, "middle").click();
  expect(await planted(page)).toEqual({ left: 0, middle: 2, right: 0 });
  await page.getByRole("button", { exact: true, name: t("puzzle.incense.light") }).click();
  await expect(altar(page).locator(".al-feedback")).toContainText(t("c1.incense_bad.01").split(" ").slice(0, 4).join(" "));
  await page.waitForTimeout(300);
  await shot(page, "05-wrong-bowl");
  await expect.poll(() => planted(page)).toEqual({ left: 0, middle: 0, right: 0 });
  expect(await isSolved(page)).toBe(false);
  expect(await page.evaluate(() => (window as unknown as { __hn: { state: { getFlag(k: string): unknown } } }).__hn.state.getFlag("incense_bad"))).toBeTruthy();
});

test("three sticks in the bowl before Grandpa's photo light, and the puzzle is solved", async ({ page }) => {
  await newGameIn(page, "altar");
  await openPuzzle(page, "incense", "#ui-layer > .altarstage");
  // by keyboard: the bowls are buttons, Enter plants one stick
  await ring(page, C1.incense.bowl).focus();
  for (let i = 0; i < C1.incense.sticks; i++) await page.keyboard.press("Enter");
  await expect(altar(page)).toContainText(t("puzzle.incense.planted", { n: C1.incense.sticks, need: C1.incense.sticks }));
  await page.getByRole("button", { exact: true, name: t("puzzle.incense.light") }).click();
  await expect(altar(page)).toHaveClass(/\blit\b/);
  await page.waitForTimeout(250);
  await shot(page, "06-three-lit");
  await expect.poll(() => isSolved(page), { timeout: 10_000 }).toBe(true);
});

test("at phone size the altar's card and tray stay on screen", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await newGameIn(page, "altar");
  await openPuzzle(page, "incense", "#ui-layer > .altarstage");
  for (const sel of [".al-card", ".al-tray"]) {
    const b = (await altar(page).locator(sel).boundingBox())!;
    expect(b.y + b.height).toBeLessThanOrEqual(391);
    expect(b.x + b.width).toBeLessThanOrEqual(845);
  }
  await page.waitForTimeout(700);
  await shot(page, "07-altar-phone");
});
