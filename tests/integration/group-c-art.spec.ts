// Group C art in the game (Thoại doc, tab "Hình nhóm C", 5/12 + 6/12): each scene
// shows the new background, and the transparent layers over it follow the story's
// state. Each state is entered for real, its layers are checked by file name, and the
// screen is kept as evidence.
// Screenshots go to web/test-results/evidence/group-c-art/ (npm run test:evidence
// writes them to production/qa/evidence/group-c-art/ instead).
//
// Run: cd web && npm run test:e2e -- group-c-art
import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const vi: Record<string, string> = JSON.parse(readFileSync(resolve(process.cwd(), "../content/i18n/vi.json"), "utf8"));
const t = (key: string): string => vi[key] ?? key;
const EVIDENCE = resolve(process.cwd(), process.env.HN_EVIDENCE === "1" ? "../production/qa/evidence/group-c-art" : "test-results/evidence/group-c-art");
async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: `${EVIDENCE}/${name}.png` });
}

type G = Record<string, any>;
const hn = <T>(page: Page, fn: (g: G, arg: any) => T, arg: unknown = null): Promise<T> =>
  page.evaluate(({ src, arg }) => new Function("g", "arg", `return (${src})(g, arg)`)((window as unknown as { __hn: G }).__hn, arg), { src: fn.toString(), arg }) as Promise<T>;

async function newGame(page: Page, chapter = "c1"): Promise<void> {
  await page.goto("/play");
  await page.getByRole("button", { exact: true, name: t("splash.enter") }).click();
  await page.getByRole("button", { exact: true, name: t("menu.new") }).click();
  if (chapter !== "c1") { await hn(page, (g, c) => { void g.startChapter(c); }, chapter); await page.waitForTimeout(400); }
  await settle(page);
}
/** Clicks through any dialogue in the way, then closes a first-run tip. */
async function settle(page: Page): Promise<void> {
  let quiet = 0;
  for (let i = 0; i < 100 && quiet < 3; i++) {
    await page.waitForTimeout(100);
    const dlg = page.locator("#ui-layer > .dlg-layer");
    if (await dlg.count()) { quiet = 0; await dlg.click(); continue; }
    quiet++;
  }
  const tip = page.locator("#ui-layer > .tip button");
  if (await tip.count()) await tip.first().click().catch(() => {});
}

interface State { flags?: Record<string, unknown>; solved?: string[]; items?: string[] }
/** Sets the state, enters the scene and waits for every picture on the stage to load. */
async function enter(page: Page, scene: string, s: State = {}): Promise<void> {
  await hn(page, (g, a) => {
    for (const [k, v] of Object.entries(a.s.flags ?? {})) g.state.setFlag(k, v);
    for (const p of a.s.solved ?? []) g.state.solved.add(p);
    for (const i of a.s.items ?? []) g.state.inventory.set(i, 1);
    void g.enterScene(a.scene);
  }, { scene, s });
  await expect.poll(() => hn(page, (g) => g.state.scene)).toBe(scene);
  await settle(page);
  await page.evaluate(async () => {
    const urls = [...document.querySelectorAll<HTMLElement>(".scene-root .stage-bg, .scene-root [style*='background']")]
      .map((n) => /url\(['"]?([^'")]+)/.exec(n.style.backgroundImage || n.style.background)?.[1]).filter(Boolean) as string[];
    await Promise.all(urls.map((u) => { const i = new Image(); i.src = u; return i.decode().catch(() => {}); }));
  });
  await page.waitForTimeout(500);
}
/** The background file and the layer files the scene is drawing now. */
async function picture(page: Page): Promise<{ bg: string; layers: string[] }> {
  return page.evaluate(() => {
    const root = document.querySelector(".scene-root")!;
    const bgEl = [...root.querySelectorAll<HTMLElement>("div")].find((d) => d.style.backgroundImage.includes("/content/assets/"));
    const bg = /assets\/([^'")]+)/.exec(bgEl?.style.backgroundImage ?? "")?.[1] ?? "";
    const layers = [...root.querySelectorAll<HTMLElement>(".bg-layer")].map((d) => d.dataset.layer ?? "");
    return { bg, layers };
  });
}
const name = (p: string) => p.replace(/^bg\//, "").replace(/\.\w+$/, "");

const cases: { id: string; chapter?: string; scene: string; s?: State; bg: string; layers: string[] }[] = [
  { id: "01-workshop-visit-1", scene: "workshop", bg: "bg/workshop_clean.jpg",
    layers: ["ws_layer_khung_thao_roi", "ws_layer_hinh_nhan_ban_tran", "ws_layer_ao_do_1_cuoi_xuong"] },
  { id: "02-workshop-visit-3", scene: "workshop", s: { flags: { workshop_visits: 2 } }, bg: "bg/workshop_clean.jpg",
    layers: ["ws_layer_khung_thao_roi", "ws_layer_hinh_nhan_ban_tran", "ws_layer_ao_do_2_giua_loi"] },
  { id: "03-workshop-visit-5", scene: "workshop", s: { flags: { workshop_visits: 4, frame_done: true } }, bg: "bg/workshop_clean.jpg",
    layers: ["ws_layer_khung_da_dung", "ws_layer_hinh_nhan_ban_tran", "ws_layer_ao_do_3_sat_cua"] },
  { id: "04-workshop-pasted", scene: "workshop", s: { flags: { workshop_visits: 3, frame_done: true, colors_done: true } }, bg: "bg/workshop_clean.jpg",
    layers: ["ws_layer_khung_da_dung", "ws_layer_hinh_nhan_ban_da_dan", "ws_layer_ao_do_4_do_sap"] },
  { id: "05-altar-before", scene: "altar", bg: "bg/altar.jpg", layers: [] },
  { id: "06-altar-incense-lit", scene: "altar", s: { flags: { incense_done: true } }, bg: "bg/altar.jpg", layers: ["altar_huong_chay_bat_nho"] },
  { id: "07-room-first", scene: "room", bg: "bg/room.jpg",
    layers: ["room_layer_cua_so_nhin_ra_gieng", "room_layer_guong_soi", "room_layer_ngan_ngo_ri_nuoc", "room_layer_bat_muoi_canh_dai"] },
  { id: "08-room-drawer-open-salt-taken", scene: "room", s: { solved: ["cabinet"], flags: { salt_taken: true } }, bg: "bg/room.jpg",
    layers: ["room_layer_cua_so_nhin_ra_gieng", "room_layer_guong_soi", "room_layer_ngan_ngo_ri_nuoc", "room_layer_ngan_suu_mo"] },
  { id: "09-ferry-ferryman", scene: "ferry", bg: "bg/menu.jpg", layers: ["menu_layer_ong_lai_do"] },
  { id: "10-yard-well", scene: "yard", bg: "bg/well.jpg", layers: [] },
  { id: "11-courtyard-2340", scene: "courtyard", s: { flags: { court_intro: true } }, bg: "bg/courtyard.jpg", layers: [] },
  { id: "12-courtyard-0000", scene: "courtyard", s: { flags: { court_intro: true }, solved: ["petition"] }, bg: "bg/courtyard_0000.jpg", layers: [] },
  { id: "13-c2-road", chapter: "c2", scene: "road", bg: "bg/c2_road.jpg", layers: ["c2_road_layer_vet_chan"] },
  { id: "14-c2-shrine-closed", chapter: "c2", scene: "shrine", bg: "bg/c2_shrine.jpg", layers: [] },
  { id: "15-c2-shrine-ajar", chapter: "c2", scene: "shrine", s: { solved: ["divination"] }, bg: "bg/c2_shrine.jpg", layers: ["c2_shrine_layer_cua_he"] },
  { id: "16-c2-inner", chapter: "c2", scene: "inner", s: { solved: ["divination", "search"] }, bg: "bg/c2_inner.jpg", layers: ["c2_inner_ban_viet_so"] },
  { id: "17-c2-cemetery", chapter: "c2", scene: "cemetery", bg: "bg/c2_cemetery.jpg", layers: [] },
  { id: "18-c2-reflection", chapter: "c2", scene: "reflection", bg: "bg/c2_reflection.jpg", layers: [] },
];

for (const c of cases) {
  test(`${c.id}: ${c.scene} shows ${name(c.bg)} with ${c.layers.length ? c.layers.join(", ") : "no layers"}`, async ({ page }) => {
    await newGame(page, c.chapter);
    await enter(page, c.scene, c.s);
    const pic = await picture(page);
    expect(pic.bg).toBe(c.bg);
    expect(pic.layers.map(name)).toEqual(c.layers);
    await shot(page, c.id);
  });
}

test("the Mận grave's hotspot names the fallen roof corner, as the cemetery art shows it", async ({ page }) => {
  await newGame(page, "c2");
  await enter(page, "cemetery");
  await page.locator('.scene-root .hs[data-hs="man"] .r').hover();
  await expect(page.locator('.scene-root .hs[data-hs="man"]')).toContainText(t("c2.cem.hs.man"));
  expect(t("c2.cem.hs.man")).toContain("sụp một góc");
  await shot(page, "19-c2-cemetery-man-label");
});

test("close-ups use the new art: page 13 joined, the midnight clock, cô Lụa's grave, the chest", async ({ page }) => {
  await newGame(page);
  await enter(page, "courtyard", { flags: { court_intro: true }, solved: ["petition"], items: ["page_top", "page_bottom", "page_full"] });
  const card = page.locator(".closeup");
  const open = async (id: string, file: string) => {
    await hn(page, (g, a) => { void g.runChain([{ op: "closeup", id: a }]); }, id);
    await expect(card).toBeVisible();
    await expect(card.locator(`img[src*="${file}"], [style*="${file}"]`).first()).toBeAttached();
    await page.waitForTimeout(700);
  };
  await open("page13", "trang13_da_ghep.jpg");
  await expect(card).toContainText(t("c1.cc.page13.title"));
  await shot(page, "20-cc-page13");
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await open("clock_zero", "petition_table_0000.jpg");
  await shot(page, "21-cc-clock-0000");
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await page.waitForTimeout(600); // the scene fades back in after a close-up
  // the inventory carries three different page pictures now
  for (const id of ["page_top", "page_bottom", "page_full"]) {
    await expect(page.locator(`.invbar .slot[data-item="${id}"] img`)).toHaveAttribute("src", new RegExp(`items/${id}\\.webp$`));
  }
  await shot(page, "22-inventory-page-pictures");

  await hn(page, (g) => { void g.startChapter("c2"); });
  await page.waitForTimeout(400);
  await settle(page);
  await enter(page, "cemetery");
  await open("grave_lua", "c2_grave_lua.jpg");
  await expect(card).toContainText(t("c2.cc.g.lua.p4"));
  await shot(page, "23-cc-grave-lua");
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await open("padlock", "c2_padlock.jpg");
  await shot(page, "24-cc-padlock");
});
