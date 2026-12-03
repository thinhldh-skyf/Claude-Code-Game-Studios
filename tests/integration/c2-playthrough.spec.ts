// Chapter 2 "Sớ cũ", played end to end the way a player does it, plus a smoke test
// that opens every scene and close-up. Answers come from fixtures/c2-walkthrough.ts;
// visible text is matched through the vi locale file. Each scene and puzzle is
// screenshotted to web/test-results/evidence/c2v1/ (CI uploads it); to refresh the
// committed evidence in production/qa/evidence/c2v1/ instead, run npm run test:evidence.
//
// Run: cd web && npm run test:e2e
import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { C2 } from "./fixtures/c2-walkthrough";

const vi: Record<string, string> = JSON.parse(readFileSync(resolve(process.cwd(), "../content/i18n/vi.json"), "utf8"));
const chapter = JSON.parse(readFileSync(resolve(process.cwd(), "../content/chapters/c2.json"), "utf8"));
const t = (key: string, vars: Record<string, string | number> = {}): string =>
  (vi[key] ?? key).replace(/\{(\w+)\}/g, (_, v: string) => String(vars[v] ?? `{${v}}`));
const EVIDENCE = process.env.HN_EVIDENCE === "1"
  ? resolve(process.cwd(), "../production/qa/evidence/c2v1")
  : resolve(process.cwd(), "test-results/evidence/c2v1");

type Hn = { state: { scene: string; getFlag(k: string): unknown; solved: Set<string>; inventory: Map<string, number> }; startChapter(id: string): Promise<void>; unlockedChapters: Set<string> };
const hn = <T>(page: Page, fn: (g: Hn, arg: string) => T, arg = ""): Promise<T> =>
  page.evaluate(({ src, arg }) => new Function("g", "arg", `return (${src})(g, arg)`)((window as unknown as { __hn: Hn }).__hn, arg), { src: fn.toString(), arg }) as Promise<T>;
const scene = (page: Page) => hn(page, (g) => g.state.scene);
const flag = (page: Page, f: string) => hn(page, (g, k) => g.state.getFlag(k), f);
const has = (page: Page, item: string) => hn(page, (g, k) => g.state.inventory.has(k), item);

async function settle(page: Page): Promise<void> {
  let quiet = 0;
  for (let i = 0; i < 200 && quiet < 3; i++) {
    await page.waitForTimeout(100);
    const dlg = page.locator("#ui-layer > .dlg-layer");
    if (await dlg.count()) {
      quiet = 0;
      const choice = dlg.locator(".choices button");
      if (await choice.count()) await choice.first().click();
      else await page.keyboard.press("Space");
      continue;
    }
    const overlay = page.locator("#ui-layer > [role=dialog]:not(.view):not(.scrim):not(.closeup)");
    if (await overlay.count()) { quiet = 0; await page.keyboard.press("Escape"); continue; }
    quiet++;
  }
}
const ring = (page: Page, id: string) => page.locator(`.scene-root .hs[data-hs="${id}"] .r`);
async function hs(page: Page, id: string): Promise<void> { await ring(page, id).click(); await settle(page); }
async function takeFrom(page: Page, id: string): Promise<void> {
  await ring(page, id).click();
  await expect(page.locator(".closeup")).toBeVisible();
  await page.locator(".closeup .btn").click();
  await settle(page);
}
async function look(page: Page, id: string): Promise<void> {
  await ring(page, id).click();
  await expect(page.locator(".closeup")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".closeup")).toHaveCount(0);
  await settle(page);
}
async function use(page: Page, item: string, id: string): Promise<void> {
  await page.locator(`.invbar .slot[data-item="${item}"]`).click();
  await ring(page, id).click();
  await settle(page);
}
async function goTo(page: Page, id: string, expected: string): Promise<void> {
  await hs(page, id);
  await expect.poll(() => scene(page)).toBe(expected);
  await settle(page);
}
const puzzle = (page: Page) => page.locator("#ui-layer > .scrim").last();
const feedback = (page: Page) => puzzle(page).locator("[role=status]").first();
async function solved(page: Page, id: string): Promise<void> {
  await expect.poll(() => hn(page, (g, p) => g.state.solved.has(p), id)).toBe(true);
}
async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: `${EVIDENCE}/${name}.png` });
}
async function startC2(page: Page): Promise<void> {
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).waitFor();
  await hn(page, (g) => { void g.startChapter("c2"); });
}

const divRows = chapter.scenes.shrine.puzzles.divination.rows as { id: string; options: { id: string; labelKey: string }[] }[];
async function pray(page: Page, prayer: Record<string, string>): Promise<void> {
  for (const r of divRows) {
    const o = r.options.find((x) => x.id === prayer[r.id])!;
    await puzzle(page).getByRole("button", { exact: true, name: t(o.labelKey) }).click();
  }
}
const cast = (page: Page) => puzzle(page).locator(".pz-foot .btn").first().click();

test("chapter 2 can be played from its start to the ending", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await test.step("intro → road, carrying the chapter 1 things", async () => {
    await startC2(page);
    await page.getByRole("button", { exact: true, name: t("common.continue") }).click();
    await expect.poll(() => scene(page)).toBe("road");
    await settle(page);
    for (const it of ["letter", "comb", "calendar", "salt"]) expect(await has(page, it)).toBe(true);
    await shot(page, "01-road");
    await look(page, "banyan");
    await look(page, "prints");
    await hs(page, "paper1");
    await goTo(page, "gate", "yard");
  });

  await test.step("yard: stele, the key in the ash, the oil lamp", async () => {
    await shot(page, "02-yard");
    await look(page, "stele");
    await takeFrom(page, "urn");
    await takeFrom(page, "table");
    expect(await has(page, "chest_key")).toBe(true);
    expect(await has(page, "lamp_mieu")).toBe(true);
    await goTo(page, "door", "shrine");
  });

  await test.step("shrine: notebook + flashlight, then three Holy casts", async () => {
    await shot(page, "03-shrine");
    await look(page, "inner_door"); // the sign: three Holy casts
    expect(await scene(page)).toBe("shrine");
    await takeFrom(page, "desk");
    expect(await has(page, "flashlight")).toBe(true);
    await look(page, "bench");
    await hs(page, "altar");
    await pray(page, C2.prayerRefused);
    await cast(page);
    await expect(feedback(page)).toContainText(t("c2.003d").slice(0, 20));
    await pray(page, C2.prayerLaughed);
    await cast(page);
    await expect(feedback(page)).toContainText(t("c2.003c").slice(0, 20));
    await pray(page, C2.prayer);
    await cast(page);
    await expect(feedback(page)).toContainText(t("puzzle.div.thanh"));
    await shot(page, "04-pz-divination");
    for (let i = 1; i < C2.casts; i++) await cast(page);
    await solved(page, "divination");
    await settle(page); // "the third Holy cast…", then the coin
    await expect(page.locator(".closeup")).toBeVisible({ timeout: 10_000 }); // the coin rolls out
    await page.locator(".closeup .btn").click();
    await settle(page);
    expect(await has(page, "coin_tu")).toBe(true);
    await goTo(page, "inner_door", "inner_dark");
  });

  await test.step("dark sanctum: mark the four signs with the flashlight, then confirm", async () => {
    await expect(puzzle(page)).toBeVisible();
    const def = chapter.scenes.inner_dark.puzzles.search;
    type Spot = { id: string; labelKey: string; foundKey: string; target?: boolean; scareKey?: string };
    const spots = def.spots as Spot[];
    const spot = (id: string) => puzzle(page).getByRole("button", { exact: true, name: t(spots.find((x) => x.id === id)!.labelKey) });
    const count = puzzle(page).locator(".srch-count");
    const confirm = puzzle(page).getByRole("button", { exact: true, name: t("puzzle.confirm") });
    const marked = (n: number) => expect(count).toHaveText(t(def.countKey, { n, of: C2.search.length }));
    // A decoy answers with its line and is marked like any other spot.
    const decoy = spots.find((x) => !x.target)!;
    await spot(decoy.id).click();
    await expect(feedback(page)).toContainText(t(decoy.foundKey).slice(0, 15));
    await marked(1);
    // Too few marks: the puzzle says how many it wants, and nothing is solved.
    await confirm.click();
    await expect(feedback(page)).toContainText(t("puzzle.search.need", { of: C2.search.length }));
    // A wrong set of four is a wrong attempt that says how many are off.
    for (const id of C2.search.slice(0, -1)) await spot(id).click();
    await marked(C2.search.length);
    await confirm.click();
    await expect(feedback(page)).toContainText(t("puzzle.search.left", { n: 1 }));
    expect(await hn(page, (g) => g.state.solved.has("search"))).toBe(false);
    // Unmark the decoy, mark the last sign, confirm.
    await spot(decoy.id).click();
    await spot(C2.search[C2.search.length - 1]).click();
    await marked(C2.search.length);
    await page.mouse.move(500, 545); // the beam on the wet footprints
    await shot(page, "05a-pz-search");
    await confirm.click();
    await solved(page, "search");
    await settle(page);
    await expect.poll(() => scene(page), { timeout: 10_000 }).toBe("inner");
    await settle(page);
  });

  await test.step("inner sanctum: oil the lock, open the chest, translate", async () => {
    await shot(page, "05-inner");
    await look(page, "chest");
    await use(page, "chest_key", "chest"); // rusted shut
    expect(await flag(page, "chest_open")).toBeNull();
    await use(page, "lamp_mieu", "chest");
    expect(await flag(page, "lock_oiled")).toBe(true);
    expect(await has(page, "lamp_mieu")).toBe(true); // oiling the lock does not use the lamp up
    await page.locator(`.invbar .slot[data-item="chest_key"]`).click();
    await ring(page, "chest").click();
    await settle(page);
    await expect(puzzle(page)).toBeVisible();
    await puzzle(page).getByRole("button", { exact: true, name: t("c2.chest.b2") }).click();
    await expect(feedback(page)).toContainText(t("c2.chest.trap2").slice(0, 12));
    await shot(page, "06-pz-chest");
    await puzzle(page).getByRole("button", { exact: true, name: t("c2.chest.b5") }).click();
    await solved(page, "chest");
    await settle(page);
    await hs(page, "paper2");
    await ring(page, "scroll").click();
    const left = chapter.scenes.inner.puzzles.translate.left as { id: string; labelKey: string }[];
    const right = chapter.scenes.inner.puzzles.translate.right as { id: string; labelKey: string }[];
    for (const [i, l] of left.entries()) {
      const r = right.find((x) => x.id === (C2.translate as Record<string, string>)[l.id])!;
      await puzzle(page).locator(".mslot").nth(i).click();
      await puzzle(page).getByRole("button", { exact: true, name: t("puzzle.match.put", { what: t(r.labelKey), where: t(l.labelKey) }) }).click();
    }
    await shot(page, "07-pz-translate");
    await puzzle(page).locator(".pz-foot .btn").first().click();
    await solved(page, "translate");
    await settle(page);
    await expect(page.locator(".closeup")).toBeVisible({ timeout: 10_000 });
    await shot(page, "08-translated");
    await page.locator(".closeup .btn").click();
    await expect.poll(() => scene(page), { timeout: 10_000 }).toBe("gate");
    await settle(page);
  });

  await test.step("cemetery: read the steles, fill the ledger, a wrong turn, then the right order", async () => {
    await shot(page, "09-gate");
    await look(page, "sign");
    await goTo(page, "path", "cemetery");
    await hs(page, "ledger"); // not every stele read yet: Minh says so
    await expect(puzzle(page)).toHaveCount(0);
    for (const g of C2.graves) await look(page, g);
    await shot(page, "10-cemetery");
    await hs(page, "ledger");
    const inputs = puzzle(page).locator(".pz-input");
    const fill = async (v: Record<string, string>) => {
      const ids = Object.keys(C2.ledger);
      for (let i = 0; i < ids.length; i++) if (await inputs.nth(i).isEditable()) await inputs.nth(i).fill(v[ids[i]]);
      // The ledger is written in, not offered: its button is its own (was "Dâng sớ").
      await puzzle(page).getByRole("button", { exact: true, name: t("c2.ledger.submit") }).click();
    };
    await fill(C2.ledgerOneWrong);
    await expect(feedback(page)).toContainText(t("puzzle.form.left", { n: 1 }));
    await expect(inputs.nth(0)).toHaveClass(/ok/);
    await shot(page, "11-pz-ledger");
    await fill(C2.ledger);
    await solved(page, "ledger");
    await settle(page);
    // Solar order starts with the mossy stele: out of turn, the fog takes Minh back.
    await ring(page, "can").click();
    await page.locator(".closeup .btn").click();
    // Talk through the fog lines until the vision itself is up, then let it fade in.
    const vision = page.locator("#ui-layer > [role=dialog][aria-modal=true]:not(.view):not(.scrim):not(.closeup)");
    for (let i = 0; i < 40 && !(await vision.count()); i++) {
      if (await page.locator("#ui-layer > .dlg-layer").count()) await page.keyboard.press("Space");
      await page.waitForTimeout(150);
    }
    await expect(vision).toBeVisible();
    await page.waitForTimeout(900);
    await shot(page, "12-ghost");
    await settle(page);
    await expect.poll(() => scene(page)).toBe("gate");
    expect(await flag(page, "ghost_seen")).toBe(true);
    await goTo(page, "path", "cemetery");
    for (const g of C2.graves) await takeFrom(page, g);
    expect(await flag(page, "cemetery_done")).toBe(true);
    await goTo(page, "pond", "pond");
  });

  await test.step("pond: Master Độ behind Minh, the reflection, the notebook, the end", async () => {
    await shot(page, "13-pond");
    await ring(page, "water").click();
    await settle(page);
    await expect.poll(() => scene(page), { timeout: 15_000 }).toBe("reflection");
    await shot(page, "14-reflection");
    await page.getByRole("button", { exact: true, name: t("common.continue") }).click();
    await expect(page.locator(".closeup")).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(1500); // the scene change fades through black first
    await shot(page, "15-notebook");
    await page.locator(".closeup .btn").click();
    await expect.poll(() => scene(page), { timeout: 15_000 }).toBe("end");
    expect(await flag(page, "c2_done")).toBe(true);
    expect(await hn(page, (g) => g.unlockedChapters.has("c3"))).toBe(true);
  });

  expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
});

test("every chapter 2 scene loads fresh and from a save, and every close-up opens", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await startC2(page);
  await page.waitForTimeout(300);
  const scenes = Object.keys(chapter.scenes);
  const closeups = Object.keys(chapter.closeups);
  const report = await page.evaluate(async ({ scenes, closeups }) => {
    const g = (window as unknown as { __hn: Record<string, any> }).__hn;
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const ui = document.getElementById("ui-layer")!;
    const strip = () => ui.querySelectorAll(":scope > .dlg-layer, :scope > .scrim, :scope > .closeup, :scope > [role=dialog]:not(.view)").forEach((n) => n.remove());
    const bad: string[] = [];
    for (const id of scenes) for (const restoring of [false, true]) {
      void g.enterScene(id, restoring); await sleep(150); strip(); g.running = 0;
      if (g.state.scene !== id && !["pond_thay", "summary"].includes(id)) bad.push(`scene ${id}${restoring ? " (from save)" : ""} did not load`);
    }
    for (const id of closeups) {
      void g.closeup(id); await sleep(80);
      const layer = ui.querySelector(":scope > .closeup");
      if (!layer) bad.push(`close-up ${id} did not open`);
      layer?.querySelectorAll("img").forEach((img) => { if ((img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth === 0) bad.push(`close-up ${id}: broken picture ${(img as HTMLImageElement).src}`); });
      strip(); g.running = 0;
    }
    return bad;
  }, { scenes, closeups });
  expect(report).toEqual([]);
  expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
});

// ---- phone size: nothing on the stage covers a hotspot ----
// Same guard as chapter 1: on a phone the enlarged inventory bar must stay below every
// ring, here with the fullest chapter 2 bag.

test("at phone size every chapter 2 hotspot ring can be clicked", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await startC2(page);
  await page.waitForTimeout(500);

  const scenes = Object.keys(chapter.scenes);
  const report = await page.evaluate(async (scenes) => {
    const g = (window as unknown as { __hn: Record<string, any> }).__hn;
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const ui = document.getElementById("ui-layer")!;
    const strip = () => ui.querySelectorAll(":scope > .dlg-layer, :scope > .scrim, :scope > .closeup, :scope > [role=dialog]:not(.view), :scope > .tip").forEach((n) => n.remove());
    for (const id of ["letter", "comb", "calendar", "salt", "lamp_mieu", "flashlight", "chest_key", "coin_tu"]) g.state.inventory.set(id, 1);
    const covered: string[] = [];
    for (const id of scenes) {
      void g.enterScene(id, true); await sleep(200); strip(); g.running = 0;
      document.querySelector<HTMLElement>(".scene-root")!.inert = false;
      for (const r of document.querySelectorAll<HTMLElement>(".scene-root .hs .r")) {
        const b = r.getBoundingClientRect();
        if (!b.width) continue;
        for (const [dx, dy] of [[0, 0], [-0.25, 0], [0.25, 0], [0, -0.25], [0, 0.25]]) {
          const hit = document.elementFromPoint(b.left + b.width * (0.5 + dx), b.top + b.height * (0.5 + dy));
          if (!hit || !r.contains(hit)) {
            covered.push(`${id}:${r.closest(".hs")?.getAttribute("data-hs")} under ${hit?.closest("[class]")?.className ?? "nothing"}`);
            break;
          }
        }
      }
    }
    return covered;
  }, scenes);

  expect(report).toEqual([]);
});

// ---- the bride in the fog is seen even on a flawless run ----
// Regression: the ghost only showed after a wrong grave, yet Master Độ later asks Minh
// whether he has seen the figure in the wedding dress.

test("lighting every grave in order still shows the ghost before the pond opens", async ({ page }) => {
  await startC2(page);
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const g = (window as unknown as { __hn: Record<string, any> }).__hn;
    g.state.inventory.set("flashlight", 1);
    g.state.solved.add("ledger"); // lighting waits for the death days
    void g.enterScene("cemetery");
  });
  await expect.poll(() => scene(page)).toBe("cemetery");
  await settle(page);
  for (const id of C2.graves) await takeFrom(page, id);
  expect(await flag(page, "cemetery_done")).toBe(true);
  expect(await flag(page, "ghost_seen")).toBe(true);
});

// ---- leaving the flow mid-chain ----
// Regression: going to the main menu while a dialogue was up left the old chain counted
// as running, so after starting again no hotspot answered a click.

test("going to the main menu mid-dialogue leaves the hotspots working afterwards", async ({ page }) => {
  await startC2(page);
  await page.getByRole("button", { exact: true, name: t("common.continue") }).click();
  await expect(page.locator("#ui-layer > .dlg-layer")).toBeVisible({ timeout: 10_000 }); // Minh's first line on the road
  await hn(page, (g) => { (g as unknown as { showMainMenu(): void }).showMainMenu(); });
  await page.getByRole("button", { exact: true, name: t("menu.new") }).waitFor();
  await hn(page, (g) => { void g.startChapter("c2"); });
  await page.getByRole("button", { exact: true, name: t("common.continue") }).click();
  await expect.poll(() => scene(page)).toBe("road");
  // Click through the dialogue as a player would (a Space press would also reach the
  // orphaned dialogue's key listener and hide the bug).
  const dlg = page.locator("#ui-layer > .dlg-layer");
  await expect(dlg).toBeVisible({ timeout: 10_000 });
  for (let i = 0; i < 20 && (await dlg.count()); i++) { await dlg.click({ position: { x: 600, y: 600 } }).catch(() => {}); await page.waitForTimeout(200); }
  await expect(dlg).toHaveCount(0);
  await page.waitForTimeout(500);
  await ring(page, "gate").click();
  await expect.poll(() => scene(page), { timeout: 5_000 }).toBe("yard");
});

// Regression: a save taken while a chain was half done (the coin close-up after the
// third Holy cast) stored "divination solved" without the coin, and the coin was lost.

test("a save made while the coin close-up is open keeps the coin reachable", async ({ page }) => {
  await startC2(page);
  await page.waitForTimeout(400);
  await page.evaluate(() => { void (window as unknown as { __hn: Record<string, any> }).__hn.enterScene("shrine"); });
  await expect.poll(() => scene(page)).toBe("shrine");
  await settle(page);
  await hs(page, "altar");
  await pray(page, C2.prayer);
  for (let i = 0; i < C2.casts; i++) await cast(page);
  await solved(page, "divination");
  for (let i = 0; i < 40 && !(await page.locator(".closeup").count()); i++) {
    if (await page.locator("#ui-layer > .dlg-layer").count()) await page.keyboard.press("Space");
    await page.waitForTimeout(150);
  }
  await expect(page.locator(".closeup")).toBeVisible();
  const saved = await page.evaluate(async () => {
    const g = (window as unknown as { __hn: Record<string, any> }).__hn;
    await g.saveToSlot(1);
    return ((await g.saves.read(1)) as { save: { solved: string[]; inventory: Record<string, number> } }).save;
  });
  // Either the casts are not in the save yet, or the coin is.
  expect(!saved.solved.includes("divination") || "coin_tu" in saved.inventory).toBe(true);
});

// Regression: closing the coin close-up without picking it up left the altar saying
// "three Holy casts" forever, and keepsake II could no longer be found.

test("a coin left on the floor can still be picked up at the altar", async ({ page }) => {
  await startC2(page);
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const g = (window as unknown as { __hn: Record<string, any> }).__hn;
    g.state.solved.add("divination");
    void g.enterScene("shrine");
  });
  await expect.poll(() => scene(page)).toBe("shrine");
  await settle(page);
  await takeFrom(page, "altar");
  expect(await has(page, "coin_tu")).toBe(true);
  expect(await flag(page, "keepsake_2")).toBe(true);
});

// Regression: Game.goto(scene) dropped the action's `transition`, so the 14 fades
// written into chapter 2 cut straight to the next scene.

test("a goto written with a fade brings the new scene in from black; a cut does not", async ({ page }) => {
  await startC2(page);
  await expect.poll(() => scene(page)).toBe(chapter.scenes[Object.keys(chapter.scenes)[0]].id);
  const curtain = page.locator("#ui-layer > .curtain");
  await hn(page, (g) => { (g as unknown as { goto(s: string, t?: string): void }).goto("inner", "slow"); });
  await expect.poll(() => scene(page)).toBe("inner");
  await expect(curtain).toHaveCount(1);
  await expect(curtain).toHaveCount(0, { timeout: 5_000 }); // lifts by itself
  await hn(page, (g) => { (g as unknown as { goto(s: string, t?: string): void }).goto("yard", "cut"); });
  await expect.poll(() => scene(page)).toBe("yard");
  await expect(curtain).toHaveCount(0);
});

// Regression: a save is read back after the content (or the game) changed under it.
// A scene renamed or cut sent the player to "Thiếu cảnh" with no way on, and a damaged
// save threw half-way through loading.

const putLocalSave = (page: Page, data: unknown) =>
  page.evaluate((d) => localStorage.setItem("hn.save.1", JSON.stringify(d)), data);
const savedAt = new Date().toISOString();

test("a save whose scene was since cut opens at the chapter's start scene", async ({ page }) => {
  await startC2(page);
  await putLocalSave(page, { chapter: "c2", scene: "cellar_cut_in_v2", flags: {}, inventory: { comb: 1 }, seen: [], solved: [], playtimeMs: 5, savedAt });
  await hn(page, (g) => { void (g as unknown as { loadSlot(n: number): Promise<void> }).loadSlot(1); });
  await expect.poll(() => scene(page)).toBe("intro"); // chapter 2 starts at its intro
  expect(await has(page, "comb")).toBe(true); // the rest of the save still loaded
  await expect(page.getByText(t("error.missingScene", { id: "cellar_cut_in_v2" }))).toHaveCount(0);
});

test("a damaged save is refused with a message and the game keeps running", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await startC2(page);
  await expect.poll(() => scene(page)).toBe("intro");
  await putLocalSave(page, { chapter: "c2", scene: "yard", flags: {}, inventory: {}, seen: 5, solved: [], playtimeMs: 0, savedAt });
  await hn(page, (g) => { void (g as unknown as { loadSlot(n: number): Promise<void> }).loadSlot(1); });
  await expect(page.getByText(t("error.saveBroken"))).toBeVisible();
  expect(await scene(page)).toBe("intro");
  expect(errors).toEqual([]);
});

// Regression: on a phone (844×390) the cast results sat below the panel's fold, so
// pressing "Khấn và gieo" seemed to do nothing.

test("at phone size each cast's result is in view after casting", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await startC2(page);
  await page.waitForTimeout(400);
  await page.evaluate(() => { void (window as unknown as { __hn: Record<string, any> }).__hn.enterScene("shrine"); });
  await expect.poll(() => scene(page)).toBe("shrine");
  await settle(page);
  await hs(page, "altar");
  await pray(page, C2.prayer);
  await cast(page);
  const latest = puzzle(page).locator(".div-cast.thanh").first();
  await expect(latest).toBeVisible();
  await page.waitForTimeout(300); // any scroll settles
  await page.screenshot({ path: "test-results/evidence/phone-divination.png" });
  // In view = inside the puzzle body's scroll area (which clips it), not just the window.
  const box = (await latest.boundingBox())!;
  const area = (await puzzle(page).locator(".pz-body").boundingBox())!;
  expect(box.y + box.height, "the cast just made is not cut off at the bottom").toBeLessThanOrEqual(area.y + area.height + 1);
  expect(box.y, "nor at the top").toBeGreaterThanOrEqual(area.y - 1);
});

// Regression: holding the flashlight and clicking "Soi đèn pin" said "Không dùng được ở
// đây"; only an empty hand opened the search.

test("clicking Soi đèn pin with the flashlight in hand opens the search", async ({ page }) => {
  await startC2(page);
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const g = (window as unknown as { __hn: Record<string, any> }).__hn;
    g.state.inventory.set("flashlight", 1);
    g.state.setFlag("visited_dark", true); // skip the first-visit lines
    void g.enterScene("inner_dark");
  });
  await expect.poll(() => scene(page)).toBe("inner_dark");
  // The search opens by itself on the way in; close it, then come back to it by hand.
  await expect(puzzle(page).locator(".srch")).toBeVisible();
  await puzzle(page).getByRole("button", { name: t("common.close") }).click();
  await expect(puzzle(page)).toHaveCount(0);
  await settle(page);
  await use(page, "flashlight", "sweep");
  await expect(puzzle(page).locator(".srch")).toBeVisible();
});
