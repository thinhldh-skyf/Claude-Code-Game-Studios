// Regressions for the UI review of 2026-12-04 (production/qa/ui-review-2026-12-04/):
// screens that looked broken on a landscape phone (844×390) or with the largest text.
// Each test measures the layout the review saw go wrong; none checks pixels.
// Screenshots go to web/test-results/evidence/ui-review/ (npm run test:evidence writes
// them to production/qa/evidence/ui-review/ instead).
//
// Run: cd web && npm run test:e2e
import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const vi: Record<string, string> = JSON.parse(readFileSync(resolve(process.cwd(), "../content/i18n/vi.json"), "utf8"));
const chapters: Record<string, any> = {
  c1: JSON.parse(readFileSync(resolve(process.cwd(), "../content/chapters/c1.json"), "utf8")),
  c2: JSON.parse(readFileSync(resolve(process.cwd(), "../content/chapters/c2.json"), "utf8")),
};
const t = (key: string): string => vi[key] ?? key;
const EVIDENCE = resolve(process.cwd(), process.env.HN_EVIDENCE === "1" ? "../production/qa/evidence/ui-review" : "test-results/evidence/ui-review");
async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: `${EVIDENCE}/${name}.png` });
}

type G = Record<string, any>;
const hn = <T>(page: Page, fn: (g: G, arg: any) => T, arg: unknown = null): Promise<T> =>
  page.evaluate(({ src, arg }) => new Function("g", "arg", `return (${src})(g, arg)`)((window as unknown as { __hn: G }).__hn, arg), { src: fn.toString(), arg }) as Promise<T>;

const PHONE = { w: 844, h: 390 };
const DESK = { w: 1280, h: 720 };
/** The largest text size a player can pick (config/game.yaml settingsScreen.textScaleMax). */
const MAX_TEXT = -1;

/** Opens the game at a size and text scale (MAX_TEXT: the largest the settings allow). */
async function boot(page: Page, size: { w: number; h: number }, scale = 1): Promise<void> {
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).waitFor();
  await hn(page, (g, s) => { g.settings.value.textScale = s < 0 ? g.tuning.settingsScreen.textScaleMax : s; g.settings.apply(); }, scale);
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
async function startChapter(page: Page, cid: string): Promise<void> {
  await hn(page, (g, c) => { void g.startChapter(c); }, cid);
  await expect.poll(() => hn(page, (g) => (g.state.scene ? g.state.chapter : ""))).toBe(cid);
  await page.waitForTimeout(600);
  await settle(page);
}
/** Goes to a scene with hotspots and the bag bar (Chapter 1 opens on Bà's letter). */
async function toScene(page: Page, id = "ferry"): Promise<void> {
  await hn(page, (g, s) => { void g.enterScene(s, true); }, id);
  await expect.poll(() => hn(page, (g) => g.state.scene)).toBe(id);
  await page.waitForTimeout(400);
  await settle(page);
}
/** Opens a puzzle the way the game does: in the scene that holds it. */
async function openPuzzle(page: Page, cid: string, id: string): Promise<void> {
  await startChapter(page, cid);
  const scene = Object.entries(chapters[cid].scenes as Record<string, any>).find(([, s]) => s.puzzles?.[id])?.[0];
  if (scene) {
    await hn(page, (g, s) => { void g.enterScene(s, true); }, scene);
    await page.waitForTimeout(400);
    await settle(page);
  }
  await hn(page, (g, p) => { void g.puzzleById(p); }, id);
  await expect(puzzle(page)).toBeVisible();
  await page.waitForTimeout(300);
}
const puzzle = (page: Page) => page.locator("#ui-layer > .scrim").last();
/** How far a puzzle's body has to scroll to show all of it (0: it all shows). */
const bodyScroll = (page: Page) => puzzle(page).locator(".pz-body").evaluate((b) => b.scrollHeight - b.clientHeight);
/** Lines of text an element's content takes up. */
const lines = (page: Page, sel: string) => page.locator(sel).evaluateAll((ns) => ns.map((n) => {
  const r = document.createRange(); r.selectNodeContents(n);
  return new Set([...r.getClientRects()].filter((x) => x.width > 1).map((x) => Math.round(x.top / 4))).size;
}));

// ---- 1. main menu on a phone ----
// Regression: on a landscape phone the last item ("Cài đặt") hung below the stage, and
// with a save (a "Tiếp tục" item on top) two items did.

test("the main menu fits a landscape phone, with a save to continue", async ({ page }) => {
  await boot(page, PHONE);
  await hn(page, (g) => { g.hasAnySave = () => true; g.continueLabel = () => "Chương I · 20:40"; g.showMainMenu(); });
  const items = page.locator(".menu-item");
  await expect(items).toHaveCount(5);
  const m = await page.evaluate(() => {
    const stage = document.getElementById("stage")!.getBoundingClientRect();
    const title = document.querySelector(".mm-h1, h1")!.getBoundingClientRect();
    const r = [...document.querySelectorAll(".menu-item")].map((b) => b.getBoundingClientRect());
    return { stageBottom: stage.bottom, titleBottom: title.bottom, top: r[0].top, bottom: Math.max(...r.map((x) => x.bottom)) };
  });
  expect(m.bottom, "the last item is inside the stage").toBeLessThanOrEqual(m.stageBottom + 0.5);
  expect(m.top, "the first item is below the title").toBeGreaterThanOrEqual(m.titleBottom);
  await shot(page, "01-menu-phone-save");
});

// ---- 2. the almanac ----
// Regression: on a phone the "Tháng 9 dương lịch" head was squeezed into four lines, the
// › buttons were cut at the panel's edge, the ‹ button sat on the "THÁNG" label, and the
// last week of the month was hidden under the fade.

for (const [size, scale, tag] of [[PHONE, 1, "phone"], [DESK, MAX_TEXT, "large-text"]] as const) {
  test(`the almanac shows the whole month and its controls (${tag})`, async ({ page }) => {
    await boot(page, size, scale);
    await openPuzzle(page, "c1", "almanac");
    expect(await bodyScroll(page), "the month fits without scrolling").toBeLessThanOrEqual(1);
    const m = await puzzle(page).evaluate((scrim) => {
      const panel = scrim.querySelector(".panel")!.getBoundingClientRect();
      const btns = [...scrim.querySelectorAll(".pz-body button")].map((b) => b.getBoundingClientRect());
      const labels = [...scrim.querySelectorAll(".alm-step > .lbl")].map((l) => l.getBoundingClientRect());
      const firsts = [...scrim.querySelectorAll(".alm-ctl > button:first-child")].map((b) => b.getBoundingClientRect());
      return { panelRight: panel.right, btnRight: Math.max(...btns.map((b) => b.right)), overlap: labels.map((l, i) => Math.min(l.right, firsts[i].right) - Math.max(l.left, firsts[i].left) > 0 && Math.min(l.bottom, firsts[i].bottom) - Math.max(l.top, firsts[i].top) > 0) };
    });
    expect(m.btnRight, "the › buttons are inside the panel").toBeLessThanOrEqual(m.panelRight);
    expect(m.overlap, "no label sits under a ‹ button").toEqual([false, false]);
    const head = await lines(page, ".papercard > div:first-child > span");
    expect(head[0], "\"Tháng 9 dương lịch\" keeps to one line").toBe(1);
    await shot(page, `02-almanac-${tag}`);
  });
}

// ---- 3. the paper effigy (match, rows) ----
// Regression: on a desktop the fifth element ("水 Thủy") dropped onto its own line in
// every row, the → sat far from its label; with large text the rows broke 3 + 2 and
// the "Đai" row was pushed out of the panel.

for (const [size, scale, tag] of [[DESK, 1, "desktop"], [DESK, MAX_TEXT, "large-text"], [PHONE, 1, "phone"]] as const) {
  test(`the paper puzzle keeps each row's five elements on one line (${tag})`, async ({ page }) => {
    await boot(page, size, scale);
    await openPuzzle(page, "c1", "paper");
    const rows = await puzzle(page).locator("[role=group]").evaluateAll((gs) => gs.map((g) => new Set([...g.querySelectorAll("button")].map((b) => Math.round(b.getBoundingClientRect().top))).size));
    expect(rows, "one line of choices per row").toEqual([1, 1, 1]);
    const gap = await puzzle(page).evaluate((scrim) => {
      const label = scrim.querySelector(".mrow-l")!.getBoundingClientRect();
      const arrow = label.right; const next = (scrim.querySelector(".mrow-l + span") as HTMLElement).getBoundingClientRect();
      return next.left - arrow;
    });
    expect(gap, "the arrow sits next to its label").toBeLessThan(40);
    expect(await bodyScroll(page), "all three rows show").toBeLessThanOrEqual(1);
    await shot(page, `03-paper-${tag}`);
  });
}

// ---- 4. the petition wheels with large text ----
// Regression: the wheel cards stayed 112px wide at the largest text, so "Phạm Văn Hùng"
// took a line per word, and the key help under them was cut by the fade.

test("the petition's wheels widen with large text", async ({ page }) => {
  await boot(page, DESK, MAX_TEXT);
  await openPuzzle(page, "c1", "petition");
  const name = await lines(page, ".wheelval b");
  expect(Math.max(...name), "a wheel's value takes at most two lines").toBeLessThanOrEqual(2);
  expect(await bodyScroll(page), "the wheels and the key help show without scrolling").toBeLessThanOrEqual(1);
  await shot(page, "04-petition-large-text");
});

// ---- 5. divination and translation on a phone ----
// Regression: the three casts (Lần 1·2·3) and the second row of meanings were below the
// fold on a phone; the player had to know to scroll.

for (const [cid, id] of [["c2", "divination"], ["c2", "translate"]] as const) {
  test(`the ${id} puzzle shows all its controls on a phone`, async ({ page }) => {
    await boot(page, PHONE);
    await openPuzzle(page, cid, id);
    expect(await bodyScroll(page), "nothing hides below the fold").toBeLessThanOrEqual(1);
    await shot(page, `05-${id}-phone`);
  });
}

// ---- 6. lists that scroll say so ----
// Regression: the chapter cards (IX–X) and the save slots ("Ô 5") were cut mid-way at
// the bottom of their list, with no sign that the list went on.

test("a list cut by its edge fades out there, on a phone", async ({ page }) => {
  await boot(page, PHONE);
  for (const [open, name] of [[(g: G) => g.showChapters(), "chapters"], [(g: G) => g.showSaveLoad("load"), "load"]] as const) {
    await hn(page, open);
    const list = page.locator("#ui-layer .scroll-y").last();
    await expect(list).toBeVisible();
    await page.waitForTimeout(300);
    const m = await list.evaluate((n) => ({ over: n.scrollHeight - n.clientHeight, more: n.classList.contains("more"), mask: getComputedStyle(n).maskImage || getComputedStyle(n).webkitMaskImage }));
    expect(m.over, `the ${name} list does scroll here`).toBeGreaterThan(4);
    expect(m.more, `the ${name} list marks the hidden rest`).toBe(true);
    expect(m.mask).toContain("gradient");
    await shot(page, `06-${name}-phone`);
    // Scrolled to the end, the fade goes.
    await list.evaluate((n) => { n.scrollTop = n.scrollHeight; });
    await expect.poll(() => list.evaluate((n) => n.classList.contains("more"))).toBe(false);
    await page.keyboard.press("Escape");
  }
});

// ---- 7–9. close-ups ----
// Regression: a lone photo sat small in a field of black; the lamp and the salt jar
// both showed the desk picture (a radio); the Chapter 2 graves Mận, Nhị and Tảo had a
// flat grey CSS block for a headstone.

test("a small close-up face is enlarged to fill its space; the red effigy keeps its size", async ({ page }) => {
  await boot(page, DESK);
  await startChapter(page, "c1");
  const size = async (id: string) => {
    await hn(page, (g, i) => { void g.closeup(i); }, id);
    const card = page.locator(".closeup .cc-stage img").first();
    await expect(card).toBeVisible();
    const r = await card.evaluate((n) => n.getBoundingClientRect().height);
    await page.keyboard.press("Escape");
    await expect(page.locator(".closeup")).toHaveCount(0);
    return r;
  };
  const photo = chapters.c1.closeups.photo.faces[0].visuals[0];
  expect(await size("photo"), "the photo is drawn larger than its card").toBeGreaterThan((photo.h ?? 375) * 1.15);
  // The effigy comes a step closer each visit: its three sizes stay in order and as given.
  const reds = [];
  for (const id of ["red_1", "red_2", "red_3"]) reds.push(await size(id));
  expect(reds.map(Math.round)).toEqual(["red_1", "red_2", "red_3"].map((id) => chapters.c1.closeups[id].faces[0].visuals[0].h));
});

test("the lamp and the salt jar show their own picture, not the desk's radio", async ({ page }) => {
  await boot(page, DESK);
  await startChapter(page, "c1");
  for (const id of ["lamp", "salt"]) {
    await hn(page, (g, i) => { void g.closeup(i); }, id);
    const srcs = await page.locator(".closeup .cc-stage img").evaluateAll((ns) => ns.map((n) => (n as HTMLImageElement).src));
    expect(srcs.some((s) => s.includes("desk")), `${id}: no desk picture`).toBe(false);
    expect(srcs.some((s) => s.includes(`items/${id}`)), `${id}: its own picture`).toBe(true);
    await shot(page, `07-closeup-${id}`);
    await page.keyboard.press("Escape");
  }
});

test("a grave with no carved photo gets a weathered headstone", async ({ page }) => {
  await boot(page, DESK);
  await startChapter(page, "c2");
  for (const id of ["grave_man", "grave_nhi", "grave_tao"]) {
    await hn(page, (g, i) => { void g.closeup(i); }, id);
    const stone = page.locator(".closeup .cc-paper.stone");
    await expect(stone).toBeVisible();
    const m = await stone.evaluate((n) => ({ layers: (getComputedStyle(n).backgroundImage.match(/url\(|gradient\(/g) ?? []).length, moss: !!n.querySelector(".cc-stone-moss"), plinth: getComputedStyle(n, "::after").content !== "none" }));
    expect(m.layers, `${id}: grain, mottling and shading, not one flat fill`).toBeGreaterThanOrEqual(3);
    expect(m.moss).toBe(true);
    expect(m.plinth).toBe(true);
    await shot(page, `08-${id}`);
    await page.keyboard.press("Escape");
  }
});

// ---- 10. close-up buttons ----
// Regression: "Lật mặt trước", "Lật về tháng 8", "Đọc hai trang" wrapped onto two lines.

for (const [size, scale, tag] of [[DESK, 1, "desktop"], [DESK, MAX_TEXT, "large-text"], [PHONE, 1, "phone"]] as const) {
  test(`close-up buttons keep their label on one line (${tag})`, async ({ page }) => {
    await boot(page, size, scale);
    await startChapter(page, "c1");
    for (const id of ["letter", "wall_calendar", "register"]) {
      await hn(page, (g, i) => { void g.closeup(i); }, id);
      await expect(page.locator(".closeup")).toBeVisible();
      for (let f = 0; f < chapters.c1.closeups[id].faces.length; f++) {
        expect(await lines(page, ".closeup button.btn2"), `${id}, face ${f + 1}`).toEqual([1, 1]);
        await page.locator(".closeup button.btn2").first().click();
      }
      await page.keyboard.press("Escape");
    }
  });
}

// ---- 11. the bag's hint line ----
// Regression: "Bấm một món để cầm lên." wrapped onto two lines on a phone and with
// large text.

for (const [size, scale, tag] of [[PHONE, 1, "phone"], [DESK, MAX_TEXT, "large-text"]] as const) {
  test(`the bag's hint keeps to one line (${tag})`, async ({ page }) => {
    await boot(page, size, scale);
    await startChapter(page, "c1");
    await toScene(page);
  await hn(page, (g) => { g.state.inventory.set("letter", 1); g.state.inventory.set("lamp", 1); g.renderCurrentScene?.(); });
    await expect(page.locator(".invbar .invdesc")).toHaveText(t("hud.inventory.tip"));
    expect(await lines(page, ".invbar .invdesc")).toEqual([1]);
  });
}

// ---- 12. small print on a phone ----
// Regression: on a phone the "HỎI BÀ" pill came out at 8px on screen, the close-up chips
// at 8.8px, the calendar's lunar days at 8–8.8px, hotspot and note text at ~10px.

test("no text on a phone is smaller than 11 screen px", async ({ page }) => {
  await boot(page, PHONE);
  await startChapter(page, "c1");
  const tiny = () => page.evaluate(() => {
    const out: string[] = [];
    for (const n of document.querySelectorAll<HTMLElement>("#stage *")) {
      if (![...n.childNodes].some((c) => c.nodeType === 3 && c.textContent!.trim())) continue;
      const r = n.getBoundingClientRect(); const s = getComputedStyle(n);
      if (!r.width || s.visibility === "hidden" || s.display === "none") continue;
      const px = parseFloat(s.fontSize) * (n.offsetWidth ? r.width / n.offsetWidth : 1);
      if (px < 10.9) out.push(`${px.toFixed(1)}px "${n.textContent!.trim().slice(0, 24)}"`);
    }
    return out;
  });
  await toScene(page);
  await hn(page, (g) => { g.state.inventory.set("salt", 2); g.renderCurrentScene?.(); });
  expect(await tiny(), "the scene: hotspot labels, the bag, the HUD").toEqual([]);
  for (const id of ["wall_calendar", "letter", "register"]) {
    await hn(page, (g, i) => { void g.closeup(i); }, id);
    await expect(page.locator(".closeup")).toBeVisible();
    expect(await tiny(), `close-up ${id}`).toEqual([]);
    await page.keyboard.press("Escape");
  }
  await openPuzzle(page, "c1", "almanac");
  expect(await tiny(), "the almanac").toEqual([]);
  await shot(page, "12-almanac-phone-text");
});

// ---- 13. the notes box says when it is cut ----
// Regression: with large text the "Minh để ý thấy" box cut its last line in half with no
// sign that more was hidden.

test("a close-up's notes fade at the edge when some are hidden", async ({ page }) => {
  await boot(page, PHONE, MAX_TEXT);
  await startChapter(page, "c1");
  await hn(page, (g) => { void g.closeup("wall_calendar"); });
  const list = page.locator(".closeup .cc-notes-list");
  await expect(list).toBeVisible();
  // Squeeze the list to two lines, as a long note would at this size.
  await list.evaluate((n) => { n.style.maxHeight = "60px"; });
  await expect.poll(() => list.evaluate((n) => n.classList.contains("more"))).toBe(true);
  await list.evaluate((n) => { n.scrollTop = n.scrollHeight; });
  await expect.poll(() => list.evaluate((n) => n.classList.contains("more"))).toBe(false);
});

// ---- 14. the item description on a touch screen ----
// Regression: tapping a bag slot (which also focuses it) left the item's description
// floating over the scene's hotspots.

test("tapping a bag slot leaves no description floating over the scene", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: PHONE.w, height: PHONE.h }, isMobile: true, hasTouch: true, locale: "vi-VN", reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).tap();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).waitFor();
  await startChapter(page, "c1");
  await toScene(page);
  await hn(page, (g) => { g.state.inventory.set("comb", 1); g.state.inventory.set("lamp", 1); g.renderCurrentScene?.(); });
  await page.locator('.invbar .slot[data-item="comb"]').tap();
  await page.waitForTimeout(300);
  await expect(page.locator(".invtip.on")).toHaveCount(0);
  await ctx.close();
});

test("the item description still shows for a mouse and for the keyboard", async ({ page }) => {
  await boot(page, DESK);
  await startChapter(page, "c1");
  await toScene(page);
  await hn(page, (g) => { g.state.inventory.set("comb", 1); g.state.inventory.set("lamp", 1); g.renderCurrentScene?.(); });
  await page.locator('.invbar .slot[data-item="comb"]').hover();
  await expect(page.locator(".invtip.on")).toHaveCount(1);
  await page.mouse.move(5, 5);
  await expect(page.locator(".invtip.on")).toHaveCount(0);
  await page.locator('.invbar .slot[data-item="comb"]').focus();
  await page.keyboard.press("Tab");
  await expect(page.locator(".invtip.on")).toHaveCount(1);
});

// ---- the register's two columns with large text ----
// Found while fixing 10: with large text the two-column register page spilled into a
// third column, cut off at the paper's right edge.

test("the register page never spills into a hidden third column", async ({ page }) => {
  await boot(page, DESK, MAX_TEXT);
  await startChapter(page, "c1");
  await hn(page, (g) => { void g.closeup("register"); });
  await page.locator(".closeup button.btn2").first().click();
  const paper = page.locator(".closeup .cc-paper");
  await expect(paper).toBeVisible();
  expect(await paper.evaluate((n) => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(1);
  await shot(page, "15-register-large-text");
});
