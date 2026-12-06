// Regressions for the group C fixes of 2026-12-04: the red effigy's salt offered too
// early, sideways and white scrollbars, the flashlight search cut off at the bottom,
// and the Chapter 2 pond showing the ferry's full moon at 04:40.
// Screenshots go to web/test-results/evidence/group-c/ (npm run test:evidence writes
// them to production/qa/evidence/group-c/ instead).
//
// Run: cd web && npm run test:e2e
import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const vi: Record<string, string> = JSON.parse(readFileSync(resolve(process.cwd(), "../content/i18n/vi.json"), "utf8"));
const c1 = JSON.parse(readFileSync(resolve(process.cwd(), "../content/chapters/c1.json"), "utf8"));
const c2 = JSON.parse(readFileSync(resolve(process.cwd(), "../content/chapters/c2.json"), "utf8"));
const t = (key: string): string => vi[key] ?? key;
const EVIDENCE = resolve(process.cwd(), process.env.HN_EVIDENCE === "1" ? "../production/qa/evidence/group-c" : "test-results/evidence/group-c");
async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: `${EVIDENCE}/${name}.png` });
}

type G = Record<string, any>;
const hn = <T>(page: Page, fn: (g: G, arg: any) => T, arg: unknown = null): Promise<T> =>
  page.evaluate(({ src, arg }) => new Function("g", "arg", `return (${src})(g, arg)`)((window as unknown as { __hn: G }).__hn, arg), { src: fn.toString(), arg }) as Promise<T>;

async function newGame(page: Page): Promise<void> {
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).click();
}
/** Clicks through any dialogue in the way. */
async function settle(page: Page): Promise<void> {
  let quiet = 0;
  for (let i = 0; i < 100 && quiet < 3; i++) {
    await page.waitForTimeout(100);
    const dlg = page.locator("#ui-layer > .dlg-layer");
    if (await dlg.count()) { quiet = 0; await dlg.click(); continue; }
    quiet++;
  }
}
const ring = (page: Page, id: string) => page.locator(`.scene-root .hs[data-hs="${id}"] .r`);
const puzzle = (page: Page) => page.locator("#ui-layer > .scrim").last();

// ---- the red effigy: salt only once it has moved ----
// Regression: the first look at the effigy, standing at the far end of the workshop,
// already offered "Dùng muối gạo", before it had taken a step.

test("the red effigy offers the salt only after it has started to move", async ({ page }) => {
  await newGame(page);
  await hn(page, (g) => { g.state.inventory.set("salt", 1); void g.enterScene("workshop"); });
  await expect.poll(() => hn(page, (g) => g.state.scene)).toBe("workshop");
  await settle(page);
  expect(await hn(page, (g) => g.state.getFlag("workshop_visits"))).toBe(1);

  const saltBtn = page.locator(".closeup").getByRole("button", { exact: true, name: t("c1.cc.red.salt") });
  await ring(page, "red").click();
  await expect(page.locator(".closeup")).toBeVisible();
  await expect(page.locator(".closeup")).toContainText(t("c1.cc.red.first"));
  await expect(saltBtn).toHaveCount(0);
  await shot(page, "01-red-effigy-first-look");
  await page.keyboard.press("Escape");
  await expect(page.locator(".closeup")).toHaveCount(0);

  // Salt used on it by hand before it moves: a line, and the threshold stays unsalted.
  await page.locator('.invbar .slot[data-item="salt"]').click();
  await ring(page, "red").click();
  await expect(page.locator("#ui-layer > .dlg-layer")).toContainText(t("c1.workshop.red.early"));
  await settle(page);
  expect(await hn(page, (g) => g.state.getFlag("workshop_salted"))).toBeFalsy();

  // Once it has come a step closer (second visit) the salt is on offer.
  await hn(page, (g) => { g.state.setFlag("workshop_visits", 2); g.state.held = null; });
  await ring(page, "red").click();
  await expect(page.locator(".closeup")).toContainText(t("c1.cc.red.say"));
  await expect(saltBtn).toBeVisible();
  await saltBtn.click();
  await settle(page);
  expect(await hn(page, (g) => g.state.getFlag("workshop_salted"))).toBe(true);
});

// ---- scroll areas: up and down only, in the game's colours ----
// Regression: every "Minh để ý thấy" box had a sideways scrollbar (the panel's gold
// corners sit 3px outside it and made it scroll), and chapter select showed the
// browser's own white scrollbar.

test("close-up notes never scroll sideways", async ({ page }) => {
  await newGame(page);
  await settle(page);
  // A long note list at large text, for the record: it scrolls up and down, in gold.
  await hn(page, (g) => { g.settings.value.textScale = 1.3; g.settings.apply(); void g.closeup("register"); });
  await expect(page.locator(".closeup .cc-notes")).toBeVisible();
  await page.waitForTimeout(400);
  await shot(page, "02-notes-large-text");
  await page.keyboard.press("Escape");
  await expect(page.locator(".closeup")).toHaveCount(0);
  const ids = (ch: { closeups: Record<string, { faces: { notesKeys?: string[] }[] }> }) =>
    Object.entries(ch.closeups).filter(([, d]) => d.faces.some((f) => f.notesKeys?.length)).map(([id]) => id);
  const bad = await page.evaluate(async (groups) => {
    const g = (window as unknown as { __hn: Record<string, any> }).__hn;
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const ui = document.getElementById("ui-layer")!;
    const out: string[] = [];
    for (const [chapter, list] of groups as [string, string[]][]) {
      if (chapter === "c2") { void g.startChapter("c2"); await sleep(400); ui.querySelectorAll(":scope > .dlg-layer, :scope > .scrim, :scope > .closeup").forEach((n) => n.remove()); g.running = 0; }
      for (const id of list) {
        void g.closeup(id); await sleep(60);
        const layer = ui.querySelector(":scope > .closeup");
        for (const n of layer?.querySelectorAll<HTMLElement>(".cc-notes, .cc-notes *") ?? []) {
          const s = getComputedStyle(n);
          const scrolls = /(auto|scroll)/.test(s.overflowX) || /(auto|scroll)/.test(s.overflowY);
          if (!scrolls) continue;
          if (n.scrollWidth > n.clientWidth) out.push(`${id}: ${n.className || n.tagName} scrolls sideways (${n.scrollWidth} > ${n.clientWidth})`);
          if (s.overflowX !== "hidden") out.push(`${id}: ${n.className || n.tagName} can scroll sideways (overflow-x ${s.overflowX})`);
          if (s.scrollbarColor === "auto") out.push(`${id}: ${n.className || n.tagName} has the browser's scrollbar`);
        }
        layer?.remove(); g.running = 0;
      }
    }
    return out;
  }, [["c1", ids(c1)], ["c2", ids(c2)]]);
  expect(bad).toEqual([]);

});

test("chapter select, settings, saves, journal and collection scroll in the game's colours", async ({ page }) => {
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  const check = () => page.evaluate(() => {
    const out: string[] = [];
    for (const n of document.querySelectorAll<HTMLElement>("#ui-layer *")) {
      const s = getComputedStyle(n);
      if (!/(auto|scroll)/.test(s.overflowY) || n.closest(".scene-root")) continue;
      const name = `${n.id || n.className || n.tagName}`;
      if (s.scrollbarColor === "auto") out.push(`${name} has the browser's scrollbar`);
      if (s.overflowX !== "hidden" && n.scrollWidth > n.clientWidth) out.push(`${name} scrolls sideways`);
    }
    return out;
  });
  await page.getByRole("button", { exact: true, name: t("menu.chapters") }).click();
  await expect(page.locator("#ui-layer .scroll-y")).toHaveCount(1);
  expect(await check()).toEqual([]);
  await page.waitForTimeout(600); // past the fade-in
  await shot(page, "03-chapter-select");
  for (const [open, label] of [["showSettings", "settings"], ["showCollection", "collection"]] as const) {
    await hn(page, (g, fn) => g[fn](), open);
    await page.waitForTimeout(200);
    expect(await check(), label).toEqual([]);
  }
  // In a game: the journal and the save list.
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).click();
  await settle(page);
  for (const open of ["showJournal", "showSaveLoad"]) {
    await hn(page, (g, fn) => (fn === "showSaveLoad" ? g.showSaveLoad("save") : g[fn]()), open);
    await page.waitForTimeout(200);
    expect(await check(), open).toEqual([]);
    await page.keyboard.press("Escape");
  }
});

// ---- the flashlight search fits its panel ----
// Regression: the 16:9 picture was taller than the room left in the panel, so the
// body scrolled and the bottom of the dark (footprints at y ≈ 97%) was cut off.

for (const [w, h, scale, tag] of [[1280, 720, 1, "desktop"], [844, 390, 1, "phone"], [1280, 720, 1.3, "large-text"]] as const) {
  test(`the flashlight search fits its panel (${tag})`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto("/play");
    await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
    await page.getByRole("button", { exact: true, name: t("menu.new") }).waitFor();
    await hn(page, (g, s) => { g.settings.value.textScale = s; g.settings.apply(); void g.startChapter("c2"); }, scale);
    await page.waitForTimeout(400);
    await hn(page, (g) => {
      g.state.inventory.set("flashlight", 1);
      g.state.setFlag("visited_dark", true);
      void g.enterScene("inner_dark");
    });
    const box = puzzle(page).locator(".srch");
    await expect(box).toBeVisible();
    await page.waitForTimeout(300);
    const m = await puzzle(page).evaluate((scrim) => {
      const body = scrim.querySelector<HTMLElement>(".pz-body")!;
      const pic = scrim.querySelector<HTMLElement>(".srch")!.getBoundingClientRect();
      const area = body.getBoundingClientRect();
      return { scroll: body.scrollHeight - body.clientHeight, top: pic.top - area.top, bottom: area.bottom - pic.bottom, left: pic.left - area.left, right: area.right - pic.right, ratio: pic.width / pic.height, width: pic.width };
    });
    expect(m.scroll, "the puzzle body does not scroll").toBeLessThanOrEqual(1);
    expect(m.bottom, "the picture's lower edge is inside the body").toBeGreaterThanOrEqual(-1);
    expect(m.top).toBeGreaterThanOrEqual(-1);
    expect(m.left).toBeGreaterThanOrEqual(-1);
    expect(m.right).toBeGreaterThanOrEqual(-1);
    expect(m.ratio).toBeCloseTo(16 / 9, 1);
    expect(m.width, "and it is still a good size").toBeGreaterThan(w > 1000 ? 600 : 250);
    await shot(page, `04-search-${tag}`);
  });
}

// ---- the pond before dawn ----
// Regression: the Chapter 2 pond reused the ferry art, full moon high in the sky,
// under a HUD that says 04:40, "trời sắp sáng".

test("the chapter 2 pond has its own pre-dawn art, with no moon in the sky", async ({ page }) => {
  await page.goto("/play");
  const pond = `/content/assets/${c2.scenes.pond.bg}`;
  const ferry = `/content/assets/${c1.scenes.ferry.bg}`;
  // Mean brightness of the moon's disc in each picture (1536×864 source; centre 1077,105).
  const moon = (src: string) => page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext("2d")!;
    x.drawImage(img, 0, 0);
    const k = img.naturalWidth / 1536;
    const d = x.getImageData(Math.round((1077 - 35) * k), Math.round((105 - 35) * k), Math.round(70 * k), Math.round(70 * k)).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
    return sum / (d.length / 4);
  }, src);
  expect(await moon(ferry), "the ferry's full moon (the test reads the right spot)").toBeGreaterThan(0.6);
  expect(await moon(pond), "no moon over the pond").toBeLessThan(0.35);

  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).waitFor();
  await hn(page, (g) => { void g.startChapter("c2"); });
  await page.waitForTimeout(400);
  await hn(page, (g) => { g.state.setFlag("visited_pond", true); void g.enterScene("pond"); });
  await expect.poll(() => hn(page, (g) => g.state.scene)).toBe("pond");
  await settle(page);
  await page.waitForTimeout(600);
  // The first-visit tip about hotspot rings sits over the sky; close it for the picture.
  const tip = page.locator("#ui-layer > .tip button");
  if (await tip.count()) await tip.first().click();
  await page.waitForTimeout(300);
  await shot(page, "05-pond-before-dawn");
});

// ---- the paper groom finished: the red effigy's fall depends on the salt ----
// Thoại doc (5/12): salted → it falls face down at the salt line; not salted → it falls
// to the floor. The top half of page 13 drops from its sleeve either way.
for (const salted of [true, false]) {
  test(`pasting the last sheet drops the red effigy ${salted ? "at the salt line" : "on the floor"}`, async ({ page }) => {
    await newGame(page);
    await settle(page);
    await hn(page, (g, s) => {
      g.state.setFlag("frame_done", true);
      g.state.setFlag("workshop_visits", 3);
      if (s) g.state.setFlag("workshop_salted", true);
      void g.enterScene("workshop");
    }, salted);
    await settle(page);
    await page.locator("#ui-layer > .tip button").click().catch(() => {}); // the first-run tip would cover the line
    await hn(page, (g) => { void g.runChain(g.currentScene.puzzles.paper.onSolve); });
    const dlg = page.locator("#ui-layer > .dlg-layer");
    const line = t(salted ? "c1.colors_done.01" : "c1.colors_done.01b");
    await expect(dlg).toContainText(line);
    await expect(dlg).toBeVisible();
    await page.waitForTimeout(4000); // let the line finish typing out before the shot
    await shot(page, salted ? "red-falls-salted" : "red-falls-unsalted");
    await settle(page);
    expect(await hn(page, (g) => g.state.inventory.has("page_top"))).toBe(true);
    expect(await hn(page, (g) => g.state.getFlag("colors_done"))).toBe(true);
  });
}
