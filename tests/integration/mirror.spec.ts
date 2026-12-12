// Grandma's mirror (Ch.I, room): the wet comb drawn before the fogged glass. First the
// steam and long wet hair caught in the comb (Figma "ch1/cc/mirror_a_suong.jpg"), then
// the reversed 子 wiped into the steam with a white face glimpsed through the strokes
// ("ch1/cc/mirror_b_chu_tu.jpg") — both creep in without the scare's white flash — then
// the steam clears on the drowned girl behind Minh's shoulder ("ch1/cc/mirror_c_hien_hinh.jpg"),
// and the hair in the comb turns out to be hers. With "reduce scares" on, all are shown dimmed.
// Screenshots go to web/test-results/evidence/mirror/ (npm run test:evidence writes
// them to production/qa/evidence/mirror/ instead).
//
// Run: cd web && npm run test:e2e -- mirror
import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const vi: Record<string, string> = JSON.parse(readFileSync(resolve(process.cwd(), "../content/i18n/vi.json"), "utf8"));
const t = (key: string): string => vi[key] ?? key;
const EVIDENCE = resolve(process.cwd(), process.env.HN_EVIDENCE === "1" ? "../production/qa/evidence/mirror" : "test-results/evidence/mirror");
async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: `${EVIDENCE}/${name}.png` });
}

/** A new game in the room, then the comb used on the mirror (soft = reduce scares). */
async function combOnMirror(page: Page, soft: boolean): Promise<void> {
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).click();
  await page.evaluate(async (soft) => {
    const g = (window as unknown as { __hn: Record<string, any> }).__hn;
    void g.enterScene("room", true); await new Promise((r) => setTimeout(r, 300));
    document.querySelectorAll("#ui-layer > .dlg-layer, #ui-layer > .tip").forEach((n) => n.remove());
    g.running = 0; const root = document.querySelector<HTMLElement>(".scene-root"); if (root) root.inert = false;
    g.state.env.reduceScare = soft; g.settings.value.reduceScare = soft;
    const room = g.chapterData.scenes.room;
    const mirror = room.hotspots.find((h: any) => h.id === "mirror");
    void g.runChain(mirror.use.comb);
  }, soft);
}

const vision = (page: Page) => page.locator("#ui-layer > [role=\"dialog\"]").last();
/** Clicks through dialogue lines until a vision with `img` in its background is up. */
async function untilVision(page: Page, img: string): Promise<void> {
  await expect.poll(async () => {
    const bg = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#ui-layer > [role=dialog] > div")].map((d) => d.style.backgroundImage || d.style.background).join(" "));
    if (bg.includes(img)) return true;
    await page.keyboard.press("Enter");
    return false;
  }, { timeout: 15_000, intervals: [400] }).toBe(true);
}

/** True while the scare's white flash layer is on the vision. */
const flashed = (page: Page) => page.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>("#ui-layer > [role=dialog] > div")].some((d) => d.style.background === "rgb(255, 255, 255)" || d.style.background === "#fff"));

test("the comb on the mirror shows the hair in the steam, the reversed 子, then the face behind Minh", async ({ page }) => {
  await combOnMirror(page, false);
  await untilVision(page, "cc/mirror_a_suong.jpg");
  await expect(vision(page)).toContainText(t("c1.mirror.steam"));
  expect(await flashed(page)).toBe(false);
  await page.waitForTimeout(900);
  await shot(page, "00-hair-in-comb");
  await page.keyboard.press("Enter");
  await untilVision(page, "cc/mirror_b_chu_tu.jpg");
  expect(await flashed(page)).toBe(false);
  await expect(vision(page)).toContainText(t("c1.mirror.01"));
  await expect(vision(page)).toHaveAttribute("aria-label", t("c1.mirror.01"));
  await page.waitForTimeout(900);
  await shot(page, "01-zi-in-steam");
  await page.keyboard.press("Enter");
  await untilVision(page, "cc/mirror_c_hien_hinh.jpg");
  await expect(vision(page)).toContainText(t("c1.mirror.hard"));
  expect(await flashed(page)).toBe(true);
  // The drowned girl is in the picture now: no drawn face over it.
  await expect(page.locator(".vis-face")).toHaveCount(0);
  await page.waitForTimeout(900);
  await shot(page, "02-face-behind");
  await page.keyboard.press("Enter");
  await expect(page.locator(".dlg")).toContainText(t("c1.mirror.hair"));
  // Clicking on through the last lines finishes the chain.
  await expect.poll(async () => {
    await page.keyboard.press("Enter");
    return page.evaluate(() => (window as unknown as { __hn: { state: { getFlag(k: string): unknown } } }).__hn.state.getFlag("mirror_done"));
  }, { timeout: 10_000, intervals: [400] }).toBeTruthy();
});

test("with reduce scares on, the hair and the 子 pictures are shown dimmed and the face only glimpsed", async ({ page }) => {
  await combOnMirror(page, true);
  await untilVision(page, "cc/mirror_a_suong.jpg");
  expect(await vision(page).evaluate((l) => (l.firstElementChild as HTMLElement).style.filter)).toContain("blur");
  await page.keyboard.press("Enter");
  await untilVision(page, "cc/mirror_b_chu_tu.jpg");
  const filter = await vision(page).evaluate((l) => (l.firstElementChild as HTMLElement).style.filter);
  expect(filter).toContain("blur");
  await page.waitForTimeout(600);
  await shot(page, "03-zi-soft");
  await page.keyboard.press("Enter");
  await untilVision(page, "cc/mirror_c_hien_hinh.jpg");
  await expect(vision(page)).toContainText(t("c1.mirror.soft"));
  // The drowned girl is veiled, not just dimmed: much darker and blurrier than the 子 picture.
  const veil = await vision(page).evaluate((l) => (l.firstElementChild as HTMLElement).style.filter);
  expect(veil).toContain("blur(10px)");
  expect(veil).toContain("brightness(0.3)");
  await page.waitForTimeout(600);
  await shot(page, "04-face-soft");
});
