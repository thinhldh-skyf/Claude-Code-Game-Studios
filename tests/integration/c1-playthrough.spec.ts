// Chapter 1, played end to end the way a player does it: click hotspots, take things
// in close-ups, hold items and use them, and solve every puzzle through its own UI
// (keyboard where the puzzle is keyboard-first). Answers come from
// fixtures/c1-walkthrough.ts; visible text is matched through the vi locale file so
// the test follows the content, not hard-coded strings.
//
// Run: cd web && npm run test:e2e
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { C1 } from "./fixtures/c1-walkthrough";

const vi: Record<string, string> = JSON.parse(readFileSync(resolve(process.cwd(), "../content/i18n/vi.json"), "utf8"));
const chapter = JSON.parse(readFileSync(resolve(process.cwd(), "../content/chapters/c1.json"), "utf8"));
const c2 = JSON.parse(readFileSync(resolve(process.cwd(), "../content/game.json"), "utf8")).chapters.find((c: { id: string }) => c.id === "c2");
const t = (key: string, vars: Record<string, string | number> = {}): string =>
  (vi[key] ?? key).replace(/\{(\w+)\}/g, (_, v: string) => String(vars[v] ?? `{${v}}`));

// ---- helpers: what a player does ----

/** Click through dialogue, visions and documents until the game waits for the player. */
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
const scene = (page: Page) => page.evaluate(() => (window as unknown as { __hn: { state: { scene: string } } }).__hn.state.scene);
const flag = (page: Page, f: string) => page.evaluate((k) => (window as unknown as { __hn: { state: { getFlag(k: string): unknown } } }).__hn.state.getFlag(k), f);

/** A hotspot's ring — the only part of it that takes a click, as for a player. */
const ring = (page: Page, id: string) => page.locator(`.scene-root .hs[data-hs="${id}"] .r`);
async function hs(page: Page, id: string): Promise<void> {
  await ring(page, id).click();
  await settle(page);
}
/** Open a close-up from a hotspot and press its action button (Nhặt, Lấy pin…). */
async function takeFrom(page: Page, id: string): Promise<void> {
  await ring(page, id).click();
  await expect(page.locator(".closeup")).toBeVisible();
  await page.locator(".closeup .btn").click();
  await settle(page);
}
/** Open a close-up from a hotspot, read it, close it. */
async function look(page: Page, id: string): Promise<void> {
  await ring(page, id).click();
  await expect(page.locator(".closeup")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".closeup")).toHaveCount(0);
  await settle(page);
}
/** Hold an item from the bag and click a hotspot with it. */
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
async function confirm(page: Page): Promise<void> {
  await puzzle(page).locator(".pz-foot .btn").click();
}
async function solved(page: Page, id: string, timeout = 5000): Promise<void> {
  await expect.poll(() => page.evaluate((p) => (window as unknown as { __hn: { state: { solved: Set<string> } } }).__hn.state.solved.has(p), id), { timeout }).toBe(true);
  await settle(page);
}
/** Grandma's tape deck: rewind to the head and reset the counter (it opens mid-tape),
 *  wind to just short of the reading, press play and let the tape run into the message;
 *  it is solved once the message has played out. */
async function playTape(page: Page, at: number): Promise<void> {
  const deck = page.locator("#ui-layer > .deckstage");
  const key = (k: string) => deck.locator(`.dk-key[data-key="${k}"]`);
  const read = async (attr: string) => Number(await deck.getAttribute(attr));
  // Hold REWIND to the head, reset the counter there, then hold FAST-FORWARD to the message.
  const hold = async (k: string, done: () => Promise<boolean>) => {
    await key(k).hover();
    await page.mouse.down();
    await expect.poll(done, { timeout: 30_000, intervals: [20] }).toBe(true);
    await page.mouse.up();
  };
  await hold("rew", async () => (await read("data-pos")) === 0);
  await deck.locator(".dk-reset").click();
  await expect(deck).toHaveAttribute("data-counter", "0");
  // Hold to well short of it (a busy machine lets go late), then tap a count at a time.
  await hold("ff", async () => (await read("data-counter")) >= at - 20);
  while ((await read("data-counter")) < at - 4) {
    const n = await read("data-counter");
    await key("ff").click();
    await expect.poll(() => read("data-counter")).toBe(n + 1);
  }
  expect(await read("data-counter")).toBeLessThanOrEqual(at); // past that, play would miss the message
  await key("play").click();
  await expect.poll(() => deck.count(), { timeout: 60_000 }).toBe(0);
}

// ---- the playthrough ----

test("chapter 1 can be played from a new game to the ending", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await test.step("menu → new game → letter", async () => {
    await page.goto("/play");
    await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
    await page.getByRole("button", { exact: true, name: t("menu.new") }).click();
    await page.getByRole("button", { exact: true, name: t("common.continue") }).click();
    await expect.poll(() => scene(page)).toBe("ferry");
    await settle(page);
  });

  await test.step("ferry: three votive notes pay the ferryman", async () => {
    await takeFrom(page, "lantern");
    await takeFrom(page, "stone");
    await look(page, "effigy"); // first look notices the sleeve
    await takeFrom(page, "effigy");
    await use(page, "votive_money", "boat");
    await expect.poll(() => scene(page)).toBe("banyan");
    await settle(page);
  });

  await test.step("banyan: the almanac in the hollow, then the road", async () => {
    await takeFrom(page, "hollow");
    await look(page, "grave");
    await goTo(page, "road", "gate");
  });

  await test.step("gate: the lock opens on the lunar date", async () => {
    await hs(page, "lock");
    const wheels = page.locator(".lockwheel");
    await expect(wheels).toHaveCount(4);
    for (let i = 0; i < 4; i++) {
      await wheels.nth(i).focus();
      for (let k = 0; k < Number(C1.gateCode[i]); k++) await page.keyboard.press("ArrowUp");
    }
    await page.locator(".lockstage .btn").click();
    await page.waitForTimeout(800); // the solved flash, then "the lock springs open…"
    await settle(page);
    await expect.poll(() => scene(page), { timeout: 10_000 }).toBe("altar");
    await settle(page);
  });

  await test.step("altar: register, tablets (mirror is called out), incense", async () => {
    await look(page, "chest");
    await hs(page, "tablets");
    const order = [...C1.tabletsStart];
    const arrange = async (target: string[]) => {
      for (let i = 0; i < target.length; i++) {
        const j = order.indexOf(target[i]);
        if (j === i) continue;
        await puzzle(page).locator(".tablet").nth(i).click();
        await puzzle(page).locator(".tablet").nth(j).click();
        [order[i], order[j]] = [order[j], order[i]];
      }
    };
    await arrange(C1.tabletsMirror);
    await confirm(page);
    // The first wrong answer of the game also says where hints are, once.
    await expect(feedback(page)).toHaveText(`${t("c1.tablets.mirror")} ${t("tip.hintInline")}`);
    await arrange(C1.tablets);
    await confirm(page);
    await solved(page, "tablets");

    await takeFrom(page, "drawer");
    await use(page, "incense", "bowls");
    // the altar: press the bowl once per stick (the keyboard's way in), then light
    for (let i = 0; i < C1.incense.sticks; i++) await puzzle(page).locator(`.al-ring[data-bowl="${C1.incense.bowl}"]`).click();
    await puzzle(page).getByRole("button", { exact: true, name: t("puzzle.incense.light") }).click();
    await solved(page, "incense");
    await goTo(page, "to_room", "room");
  });

  await test.step("room: lamp, tape, salt; dead radio; the cabinet", async () => {
    await takeFrom(page, "lamp");
    await takeFrom(page, "pillow");
    await takeFrom(page, "salt");
    await hs(page, "radio");
    expect(await flag(page, "seen_radio_dead")).toBe(true);

    await hs(page, "cabinet");
    const pick = async (glyphs: string[]) => {
      for (const g of glyphs) await puzzle(page).locator(".pz-body button", { hasText: new RegExp(`^${g}$`) }).first().click();
    };
    await pick([C1.cabinet[0], C1.cabinet[1], C1.cabinetTrap, C1.cabinet[3], C1.cabinet[4]]);
    await confirm(page);
    await expect(feedback(page)).toContainText(t("c1.cabinet.ngo"));
    await page.keyboard.press("Escape");
    await hs(page, "cabinet");
    await pick(C1.cabinet);
    await confirm(page);
    await solved(page, "cabinet");
    await goTo(page, "back", "altar");
    await goTo(page, "to_workshop", "workshop");
  });

  await test.step("workshop: batteries, frame, paper colours, join the page", async () => {
    await takeFrom(page, "toolbox");
    await use(page, "lamp", "frame");
    for (let p = 0; p < C1.frameClicks.length; p++) {
      for (let k = 0; k < C1.frameClicks[p]; k++) await puzzle(page).getByRole("button", { name: new RegExp(`^${t("puzzle.rotate.piece", { n: p + 1 })} \\(`) }).click();
    }
    await confirm(page);
    await solved(page, "frame");

    await hs(page, "bench");
    for (const [part, colour] of Object.entries(C1.paper)) {
      await puzzle(page).getByRole("button", { exact: true, name: `${t(part)}: ${t(colour)}` }).click();
    }
    await confirm(page);
    await solved(page, "paper");

    await page.locator('.invbar .slot[data-item="page_top"]').click();
    await page.locator(".invbar").getByRole("button", { exact: true, name: t("hud.inspect") }).click();
    for (let p = 0; p < C1.pageClicks.length; p++) {
      for (let k = 0; k < C1.pageClicks[p]; k++) await puzzle(page).getByRole("button", { name: new RegExp(`^${t("puzzle.rotate.piece", { n: p + 1 })} \\(`) }).click();
    }
    await confirm(page);
    await solved(page, "page_join");
    await goTo(page, "back", "altar");
    await goTo(page, "to_room", "room");
  });

  await test.step("room: power the radio, play part 3, the comb and the mirror, the sill", async () => {
    await use(page, "batteries", "radio");
    await use(page, "cassette", "radio");
    await playTape(page, C1.tape);
    await solved(page, "cassette");
    await use(page, "comb", "mirror");
    expect(await flag(page, "mirror_done")).toBe(true);
    await look(page, "sill");
    await goTo(page, "back", "altar");
    await goTo(page, "to_yard", "yard");
  });

  await test.step("yard: tilt the lamp to the sill's angle, salt the well, pull the rope", async () => {
    await use(page, "lamp", "well");
    const knob = page.locator(".wellknob");
    await expect(knob).toBeFocused();
    for (let k = 0; k < C1.wellPresses; k++) await page.keyboard.press("ArrowRight");
    await page.locator(".wellstage .btn").click(); // Soi
    await expect(page.locator(".wellstage .btn")).toHaveText(t("common.continue"));
    await page.locator(".wellstage .btn").click(); // Tiếp tục
    await solved(page, "well_angle");
    await use(page, "salt", "well");
    await hs(page, "rope");
    expect(await flag(page, "well_pulled")).toBe(true);
    await goTo(page, "to_court", "courtyard");
  });

  await test.step("courtyard: the fourth note, the petition, the burning", async () => {
    await takeFrom(page, "steps");
    await hs(page, "table");
    await expect(page.locator(".wheelval").first()).toBeFocused();
    for (let c = 0; c < C1.petition.length; c++) {
      const col = C1.petition[c];
      if (c > 0) await page.keyboard.press("Tab");
      for (const k of col.keys ?? []) await page.keyboard.press(k);
      if (col.type) await page.keyboard.type(col.type);
    }
    await confirm(page);
    await solved(page, "petition");
    await use(page, "wet_effigy", "urn");
    await use(page, "petition", "urn");
    await use(page, "votive_money", "urn");
    await use(page, "lamp", "urn");
    await expect.poll(() => scene(page), { timeout: 15_000 }).toBe("end");
    expect(await flag(page, "chapter_done")).toBe(true);
  });

  await test.step("the ending's Continue goes straight into chapter 2", async () => {
    await page.getByRole("button", { exact: true, name: t("common.continue") }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __hn: { state: { chapter: string } } }).__hn.state.chapter)).toBe("c2");
    await expect.poll(() => scene(page)).toBe(c2.startScene);
  });

  expect(errors, `page errors:\n${errors.join("\n")}`).toEqual([]);
});

// ---- broad smoke: every scene and every close-up opens without an error ----

test("every scene loads fresh and from a save, and every close-up opens", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).click();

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
      if (g.state.scene !== id) bad.push(`scene ${id}${restoring ? " (from save)" : ""} did not load`);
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
// Regression: on a phone the enlarged inventory bar sat over hotspots at the bottom of
// the picture (the ferry stone, the salt, the paper bench, the petition table).

test("at phone size every hotspot ring can be clicked in every scene", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).click();

  const scenes = Object.keys(chapter.scenes);
  const report = await page.evaluate(async (scenes) => {
    const g = (window as unknown as { __hn: Record<string, any> }).__hn;
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const ui = document.getElementById("ui-layer")!;
    const strip = () => ui.querySelectorAll(":scope > .dlg-layer, :scope > .scrim, :scope > .closeup, :scope > [role=dialog]:not(.view), :scope > .tip").forEach((n) => n.remove());
    // A full bag: the bar is as wide and tall as it gets.
    for (const id of ["letter", "votive_money", "lamp", "salt", "comb"]) g.state.inventory.set(id, 1);
    const covered: string[] = [];
    for (const id of scenes) {
      void g.enterScene(id, true); await sleep(200); strip(); g.running = 0;
      // A stripped dialogue never closes its modal, which leaves the scene inert.
      document.querySelector<HTMLElement>(".scene-root")!.inert = false;
      for (const r of document.querySelectorAll<HTMLElement>(".scene-root .hs .r")) {
        const b = r.getBoundingClientRect();
        if (!b.width) continue;
        // The centre and four points halfway to the edge must all land on the ring.
        const pts = [[0, 0], [-0.25, 0], [0.25, 0], [0, -0.25], [0, 0.25]];
        for (const [dx, dy] of pts) {
          const x = b.left + b.width * (0.5 + dx), y = b.top + b.height * (0.5 + dy);
          const hit = document.elementFromPoint(x, y);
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

// ---- autosave after a hotspot's actions ----
// Regression: progress from a look or an item use (not a pickup, scene change or
// solve) was not saved, so a reload rolled it back and one-time scares replayed.

test("progress from looking at something survives a reload", async ({ page }) => {
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).click();
  await page.evaluate(() => { void (window as unknown as { __hn: { enterScene(id: string): Promise<void> } }).__hn.enterScene("altar"); });
  await settle(page);
  await page.waitForTimeout(800); // the scene-entry autosave has been written

  await look(page, "chest"); // sets the genealogy flag and logs the register
  expect(await flag(page, "genealogy")).toBe(true);
  await page.waitForTimeout(800);

  await page.reload();
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { name: new RegExp(`^${t("menu.continue")}`) }).click();
  await expect.poll(() => scene(page)).toBe("altar");
  expect(await flag(page, "genealogy")).toBe(true);
});

// ---- first visit, keyboard in dialogue, old saves ----

test("a first visit asks for nothing before its session exists", async ({ page }) => {
  // Regression: settings, saves and progress were fetched before the session cookie,
  // so a brand-new player's first page load got 401s.
  const unauthorized: string[] = [];
  page.on("response", (r) => { if (r.status() === 401) unauthorized.push(r.url()); });
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).waitFor();
  await page.waitForTimeout(500);
  expect(unauthorized).toEqual([]);
});

test("while a dialogue is open Tab stays out of the scene behind it", async ({ page }) => {
  // Regression: Tab walked onto the hotspots under the dialogue box.
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).click();
  await page.getByRole("button", { exact: true, name: t("common.continue") }).click();
  await expect(page.locator("#ui-layer > .dlg-layer")).toBeVisible(); // the ferry's opening lines
  const inScene: string[] = [];
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    const where = await page.evaluate(() => (document.activeElement?.closest(".scene-root") ? document.activeElement.getAttribute("data-hs") ?? "?" : ""));
    if (where) inScene.push(where);
  }
  expect(inScene).toEqual([]);
});

test("a save without an incense count starts with the configured incense", async ({ page }) => {
  // Regression: older saves without the count loaded 3 sticks; a new game starts with
  // hints.incenseStart (config/game.yaml, served at /api/config).
  const config = await (await page.request.get("/api/config")).json();
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).waitFor();
  const incense = await page.evaluate(() => {
    const st = (window as unknown as { __hn: { state: { load(s: unknown): void; incense: number } } }).__hn.state;
    st.load({ chapter: "c1", scene: "altar", flags: {}, inventory: {}, seen: [], solved: [], playtimeMs: 0 });
    return st.incense;
  });
  expect(incense).toBe(config.hints.incenseStart);
});

test("the game plays by the settings the server sends, not numbers of its own", async ({ page }) => {
  // config/game.yaml + admin overrides arrive at /api/config; change three of them
  // on the way in and the game must follow each.
  const sent = await (await page.request.get("/api/config")).json();
  const changed = structuredClone(sent);
  changed.hints.incenseStart = sent.hints.incenseStart + 2;
  changed.hints.cap = sent.hints.cap + 2;
  changed.settingsScreen.textScaleMax = 1.8;
  changed.saves.slots = sent.saves.slots + 2;
  await page.route("**/api/config", (r) => r.fulfill({ json: changed }));
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __hn: { state: { incense: number } } }).__hn.state.incense)).toBe(changed.hints.incenseStart);
  const cap = await page.evaluate(() => (window as unknown as { __hn: { state: { incenseCap: number } } }).__hn.state.incenseCap);
  expect(cap).toBe(changed.hints.cap);
  const rows = await page.evaluate(() => (window as unknown as { __hn: { saves: { list(): Promise<unknown[]> } } }).__hn.saves.list().then((l) => l.length));
  expect(rows).toBe(changed.saves.slots);
  await page.evaluate(() => (window as unknown as { __hn: { showSettings(): void } }).__hn.showSettings());
  await expect(page.locator("input.set-range").first()).toHaveAttribute("max", "1.8");
});

// ---- screen readers: what changes is read out ----
// Regressions: the tape counter and the almanac changed silently, and the puzzle's
// hint button was a "☰" that read as a menu.

test("puzzles read out the tape counter and the almanac page, and show the incense hint pill", async ({ page }) => {
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).click();
  const open = (scene: string, id: string) => page.evaluate(async ([sc, pz]) => {
    const g = (window as unknown as { __hn: Record<string, any> }).__hn;
    void g.enterScene(sc, true); await new Promise((r) => setTimeout(r, 300));
    document.querySelectorAll("#ui-layer > .dlg-layer, #ui-layer > .tip").forEach((n) => n.remove());
    g.running = 0; const root = document.querySelector<HTMLElement>(".scene-root"); if (root) root.inert = false;
    void g.puzzleById(pz);
  }, [scene, id]);

  await open("room", "cassette");
  await expect(puzzle(page).locator(".hintpill")).toHaveAttribute("aria-label", /\d/); // "…, còn 4 nén"
  await puzzle(page).getByRole("button", { exact: true, name: t("puzzle.deck.ff") }).click();
  await page.waitForTimeout(300);
  await puzzle(page).getByRole("button", { exact: true, name: t("puzzle.deck.stop") }).click();
  const reads = new RegExp(t("puzzle.deck.at", { n: "\\d{3}" }).replace(/\./g, "\\."));
  await expect(puzzle(page).locator("[aria-live]").filter({ hasText: reads })).toHaveCount(1);
  await page.keyboard.press("Escape");

  await open("gate", "almanac");
  await puzzle(page).getByRole("button", { name: t("almanac.next", { what: t("almanac.month") }) }).click();
  await expect(puzzle(page).locator("[aria-live]").filter({ hasText: t("almanac.monthSolar", { m: 10 }) })).toHaveCount(1);
});

// Regression: after the well, "Hỏi bà" in the workshop said there was no hint; the way
// on (the courtyard) is only reachable from the well yard, so a stuck player had to
// read the content files. The chapter's route now answers when a scene has nothing.

test("asking for a hint in a scene with nothing left points the way to the next place", async ({ page }) => {
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).click();
  await page.evaluate(async () => {
    const g = (window as unknown as { __hn: Record<string, any> }).__hn;
    for (const f of ["gate_open", "frame_done", "colors_done", "page_joined", "well_done", "well_pulled"]) g.state.setFlag(f, true);
    g.state.inventory.set("lamp", 1);
    void g.enterScene("workshop", true); // as if loaded from a save: no arrival lines
    await new Promise((r) => setTimeout(r, 300));
    document.querySelectorAll("#ui-layer > .dlg-layer, #ui-layer > .tip").forEach((n) => n.remove());
    g.running = 0; const root = document.querySelector<HTMLElement>(".scene-root"); if (root) root.inert = false;
  });
  await page.locator(".hud .hintpill").click();
  await expect(page.getByText(t("hint.none"))).toHaveCount(0);
  await page.getByRole("button", { name: t("hint.free") }).click();
  await expect(page.getByText(t(chapter.hints.to_court.levels[0]))).toBeVisible();
});

test("chapter select keeps a locked chapter's subtitle hidden", async ({ page }) => {
  const game = JSON.parse(readFileSync(resolve(process.cwd(), "../content/game.json"), "utf8"));
  const locked = game.chapters.filter((c: { unlockedByDefault: boolean; subtitleKey?: string }) => !c.unlockedByDefault && c.subtitleKey);
  const open = game.chapters.find((c: { unlockedByDefault: boolean }) => c.unlockedByDefault);
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.chapters") }).click();
  await expect(page.getByText(t(open.subtitleKey), { exact: true })).toBeVisible();
  for (const c of locked) await expect(page.getByText(t(c.subtitleKey), { exact: true })).toHaveCount(0);
  await page.screenshot({ path: "test-results/evidence/chapter-select-locked.png" });
});

test("the game reports its play to the server: chapter, scenes, puzzles, hints and play time", async ({ page }) => {
  // Play data goes to POST /api/events in batches (web/src/engine/telemetry.ts).
  type Batch = { sessionId: string; meta: { locale: string; viewportW: number; activeMs: number }; events: { type: string; chapter?: string; scene?: string; puzzle?: string; data?: Record<string, unknown> }[] };
  const sent: Batch[] = [];
  await page.route("**/api/events", async (r) => { sent.push(JSON.parse(r.request().postData() ?? "{}")); await r.fulfill({ status: 204 }); });
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).click();
  await expect.poll(() => scene(page)).toBeTruthy();
  type G = { __hn: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  await page.evaluate(async () => {
    const g = (window as unknown as G).__hn;
    void g.enterScene("altar", true); // as if loaded from a save: no arrival lines
    await new Promise((r) => setTimeout(r, 300));
    document.querySelectorAll("#ui-layer > .dlg-layer, #ui-layer > .tip").forEach((n) => n.remove());
    g.running = 0; const root = document.querySelector<HTMLElement>(".scene-root"); if (root) root.inert = false;
  });
  void page.evaluate(() => (window as unknown as G).__hn.puzzleById("tablets"));
  await expect(page.locator(".scrim")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".scrim")).toHaveCount(0);
  const played = await page.evaluate(async () => {
    const g = (window as unknown as G).__hn;
    g.burnIncense("tablets");
    await new Promise((r) => setTimeout(r, 300));
    g.showPause(); // banks the play time so far into the save
    await g.tel.flush();
    return g.state.playtimeMs as number;
  });

  const events = sent.flatMap((b) => b.events);
  const types = events.map((e) => e.type);
  for (const want of ["session_start", "chapter_start", "scene_enter", "puzzle_open", "puzzle_close", "hint"]) expect(types).toContain(want);
  expect(events.find((e) => e.type === "chapter_start")?.chapter).toBe("c1");
  expect(events.find((e) => e.type === "puzzle_open")).toMatchObject({ chapter: "c1", scene: "altar", puzzle: "tablets" });
  expect(events.find((e) => e.type === "hint")?.data).toMatchObject({ level: 1 });
  expect(new Set(sent.map((b) => b.sessionId)).size).toBe(1);
  expect(sent[0].sessionId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(sent[0].meta.locale).toBe("vi");
  // Saves had playtimeMs 0 forever; now it counts time spent in a scene.
  expect(played).toBeGreaterThan(200);
  expect(sent.at(-1)?.meta.activeMs).toBeGreaterThan(200);
});
