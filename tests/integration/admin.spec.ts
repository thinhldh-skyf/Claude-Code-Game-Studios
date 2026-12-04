// The admin site at /admin, driven the way an admin uses it, against a fake admin API
// (fixtures/admin-api.ts) because the Playwright server runs without a database. The
// real API is covered by the Go tests in server/internal/httpserver/admin_*_test.go.
// Each page is screenshotted to web/test-results/evidence/admin/; to refresh the
// committed evidence in production/qa/evidence/admin/, run npm run test:evidence.
//
// Run: cd web && npm run test:e2e -- admin
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { FakeAdmin, P1, XSS } from "./fixtures/admin-api";

const EVIDENCE = process.env.HN_EVIDENCE === "1"
  ? resolve(process.cwd(), "../production/qa/evidence/admin")
  : resolve(process.cwd(), "test-results/evidence/admin");
mkdirSync(EVIDENCE, { recursive: true });
/** Full-page screenshots, except with a dialog open (the dialog sits in the viewport). */
const shot = (page: Page, name: string, fullPage = true) => page.screenshot({ path: `${EVIDENCE}/${name}.png`, fullPage });

/** Uncaught page errors, and console errors other than the web fonts (offline in CI). */
function watchErrors(page: Page): string[] {
  const errs: string[] = [];
  page.on("pageerror", (e) => errs.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !/fonts\.g|Failed to load resource/.test(m.text())) errs.push(`console: ${m.text()}`);
  });
  return errs;
}

async function signIn(page: Page, api: FakeAdmin, hash = ""): Promise<void> {
  await api.install(page);
  await page.goto(`/admin${hash}`);
  await page.getByLabel("Username").fill("thinh");
  await page.getByLabel("Password").fill(api.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".page-head h1")).toBeVisible();
}

test.describe("admin", () => {
  test("a wrong password is refused, then signing in shows the overview with charts", async ({ page }) => {
    const errs = watchErrors(page);
    const api = new FakeAdmin();
    await api.install(page);
    await page.goto("/admin");
    await page.getByLabel("Username").fill("thinh");
    await page.getByLabel("Password").fill("nope");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toHaveText("Wrong username or password.");
    await shot(page, "01-sign-in");

    await page.getByLabel("Password").fill(api.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator(".page-head h1")).toHaveText("Overview");
    expect(api.calls.find((c) => c.path === "/login")?.adminHeader).toBe("1");

    // headline numbers from the fake overview
    const tile = (label: string) => page.locator(".tile", { has: page.locator(".tile-label", { hasText: label }) });
    await expect(tile("Active players").locator(".tile-value")).toHaveText("789");
    await expect(tile("Sessions").locator(".tile-value")).toHaveText("2,345");
    await expect(tile("Median session").locator(".tile-value")).toHaveText("12m 34s");
    await expect(tile("Errors")).toHaveClass(/critical/);
    await expect(page.locator(".chart-card canvas")).toHaveCount(4);

    // the range asked for is the last dashboard.defaultRangeDays (7) days
    const ov = api.calls.find((c) => c.path === "/overview")!;
    const days = (Date.parse(ov.query.to) - Date.parse(ov.query.from)) / 86400000 + 1;
    expect(days).toBe(7);
    expect(ov.query.tz).toBeTruthy();

    // every chart can show its numbers as a table
    const card = page.locator(".chart-card", { hasText: "Players and sessions" });
    await card.getByRole("button", { name: "Table" }).click();
    await expect(card.locator("table")).toContainText("Dec 2");
    await expect(card.locator("tbody tr").nth(1)).toContainText("340"); // sessions on day 2
    await expect(page.locator(".share li", { hasText: "Vietnamese" })).toContainText("2,000 · 85%");
    await card.getByRole("button", { name: "Table" }).click();
    await shot(page, "02-overview");

    // switching the range asks again with the new dates
    await page.getByLabel("Range").selectOption("30");
    await expect.poll(() => api.calls.filter((c) => c.path === "/overview").length).toBe(2);
    const ov2 = api.calls.filter((c) => c.path === "/overview")[1];
    expect((Date.parse(ov2.query.to) - Date.parse(ov2.query.from)) / 86400000 + 1).toBe(30);
    expect(errs).toEqual([]);
  });

  test("every page opens, and text from players is shown as text, never run", async ({ page }) => {
    const errs = watchErrors(page);
    const api = new FakeAdmin();
    await signIn(page, api);
    const pages: [string, string, string][] = [
      ["Realtime", "Realtime", "03-realtime"],
      ["Chapter progress", "Chapter progress", "04-funnel"],
      ["Puzzles & hints", "Puzzles & hints", "05-puzzles"],
      ["Errors", "Errors", "06-errors"],
      ["Players", "Players", "07-players"],
      ["Play sessions", "Play sessions", "08-sessions"],
      ["Save slots", "Save slots", "09-saves"],
      ["Game settings", "Game settings", "10-settings"],
      ["Server logs", "Server logs", "11-logs"],
      ["Audit log", "Audit log", "12-audit"],
      ["Admin accounts", "Admin accounts", "13-accounts"],
    ];
    for (const [link, title, file] of pages) {
      await page.getByRole("navigation", { name: "Admin pages" }).getByRole("link", { name: link, exact: true }).click();
      await expect(page.locator(".page-head h1")).toHaveText(title);
      await expect(page.locator(".page-body .loading")).toHaveCount(0);
      await expect(page.locator(".page-body .notice.error")).toHaveCount(0);
      if (title === "Realtime") await expect(page.locator(".feed-row").first()).toBeVisible();
      await shot(page, file);
    }
    // the error message the fake sends is markup; it must appear literally
    await page.getByRole("link", { name: "Errors", exact: true }).click();
    await expect(page.locator(".err-msg").first()).toContainText(XSS);
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    expect(await page.locator(".page-body img").count()).toBe(0);

    // the funnel opens a chapter's scenes
    await page.getByRole("link", { name: "Chapter progress" }).click();
    await page.getByRole("button", { name: /Scenes of C2/ }).click();
    await expect(page.locator(".chart-card", { hasText: "Scenes reached" })).toBeVisible();
    expect(api.calls.some((c) => c.path === "/funnel/c2")).toBe(true);

    // a session's timeline, from the sessions table
    await page.getByRole("link", { name: "Play sessions" }).click();
    await page.getByRole("button", { name: /Open session/ }).click();
    await expect(page.locator(".page-body")).toContainText("puzzle_solve");
    await expect(page.locator(".page-body")).toContainText("+Time");
    await shot(page, "14-session-timeline");
    expect(errs).toEqual([]);
  });

  test("settings save in range values, refuse out of range ones, and reset an override", async ({ page }) => {
    const api = new FakeAdmin();
    await signIn(page, api, "#/settings");
    const field = page.locator('form.setting[data-key="hints.incenseStart"]');
    const input = field.getByLabel("Incense start");
    const save = field.getByRole("button", { name: "Save" });
    await expect(save).toBeDisabled(); // nothing changed yet

    await input.fill("25");
    await expect(field.locator(".field-error")).toHaveText("At most 20.");
    await expect(save).toBeDisabled();
    await input.fill("2.5");
    await expect(field.locator(".field-error")).toHaveText("Must be a whole number.");

    // the server's rule check (incenseStart <= cap) comes back as the field's message
    await input.fill("9");
    await save.click();
    await expect(field.locator(".field-error")).toContainText("hints.incenseStart <= hints.cap");

    await input.fill("5");
    await save.click();
    await expect(page.locator(".toast")).toContainText("hints.incenseStart = 5");
    const put = api.calls.find((c) => c.method === "PUT" && c.body && (c.body as { value: number }).value === 5)!;
    expect(put.path).toBe("/config/hints.incenseStart");
    expect(put.adminHeader).toBe("1");
    await expect(page.locator('form.setting[data-key="hints.incenseStart"] .chip.changed')).toContainText("changed by thinh");

    // enum and bool fields send their own types
    await page.locator('form.setting[data-key="ui.textSpeed"]').getByLabel("Text speed").selectOption("fast");
    await page.locator('form.setting[data-key="ui.textSpeed"]').getByRole("button", { name: "Save" }).click();
    await expect.poll(() => api.calls.some((c) => c.method === "PUT" && JSON.stringify(c.body) === '{"value":"fast"}')).toBe(true);
    await page.locator('form.setting[data-key="ui.showHotspots"]').getByRole("switch").check();
    await page.locator('form.setting[data-key="ui.showHotspots"]').getByRole("button", { name: "Save" }).click();
    await expect.poll(() => api.calls.some((c) => c.method === "PUT" && JSON.stringify(c.body) === '{"value":true}')).toBe(true);

    // reset deletes the override
    await page.locator('form.setting[data-key="hints.cap"]').getByRole("button", { name: "Reset" }).click();
    await expect.poll(() => api.calls.some((c) => c.method === "DELETE" && c.path === "/config/hints.cap")).toBe(true);
    await expect(page.locator('form.setting[data-key="hints.cap"]').getByLabel("Cap")).toHaveValue("6");

    // the search narrows the list
    await page.getByLabel("Find a setting").fill("hotspot");
    await expect(page.locator("form.setting:visible")).toHaveCount(1);
  });

  test("deleting a save and unlocking a chapter ask first, then call the API", async ({ page }) => {
    const api = new FakeAdmin();
    await signIn(page, api, `#/players/${P1}`);
    await expect(page.locator(".page-body")).toContainText("Before the well");

    // cancel does nothing
    await page.getByRole("button", { name: "Delete save slot 1" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    expect(api.calls.some((c) => c.method === "DELETE")).toBe(false);

    await page.getByRole("button", { name: "Delete save slot 1" }).click();
    await expect(page.getByRole("dialog")).toContainText("A full copy goes to the audit log");
    await shot(page, "15-delete-save-confirm", false);
    await page.getByRole("dialog").getByRole("button", { name: "Delete save" }).click();
    await expect(page.locator(".page-body")).not.toContainText("Before the well");
    expect(api.calls.find((c) => c.method === "DELETE")!.path).toBe(`/players/${P1}/saves/1`);

    await page.getByLabel("Chapter to unlock").selectOption("c2");
    await page.getByRole("button", { name: "Unlock", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Unlock" }).click();
    await expect(page.locator(".chips").first()).toContainText("C2");
    expect(api.calls.some((c) => c.method === "POST" && c.path === `/players/${P1}/chapters/c2`)).toBe(true);

    await expect(page.locator(".toast")).toHaveCount(0, { timeout: 10_000 });
    await shot(page, "16-player");

    // a save opens as JSON
    await page.getByRole("button", { name: "View save slot 0" }).click();
    await expect(page.getByRole("dialog").locator("pre")).toContainText('"scene": "altar"');
    await shot(page, "17-save-json", false);
  });

  test("a viewer sees no audit log or accounts and can't change settings or saves", async ({ page }) => {
    const api = new FakeAdmin();
    api.role = "viewer";
    await signIn(page, api, "#/settings");
    const nav = page.getByRole("navigation", { name: "Admin pages" });
    await expect(nav.getByRole("link", { name: "Audit log" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Admin accounts" })).toHaveCount(0);
    await expect(page.locator(".page-body")).toContainText("Your role can only view.");
    await expect(page.locator('form.setting[data-key="hints.cap"]').getByLabel("Cap")).toBeDisabled();
    await expect(page.locator("form.setting").getByRole("button", { name: "Save" })).toHaveCount(0);

    await page.goto(`/admin#/players/${P1}`);
    await expect(page.locator(".page-body")).toContainText("Before the well");
    await expect(page.getByRole("button", { name: /Delete save/ })).toHaveCount(0);
    await expect(page.getByText("Admin actions")).toHaveCount(0);

    await page.goto("/admin#/audit");
    await expect(page.locator(".page-body")).toContainText("your role can't open it");
  });

  test("realtime shows the stream's numbers, events and log lines, and a signed-out stream returns to sign-in", async ({ page }) => {
    const api = new FakeAdmin();
    await signIn(page, api, "#/realtime");
    const tile = (label: string) => page.locator(".tile", { has: page.locator(".tile-label", { hasText: label }) }).locator(".tile-value");
    await expect(tile("Sessions playing")).toHaveText("3");
    await expect(tile("Events / min")).toHaveText("41");
    const events = page.getByRole("list", { name: /Play events/ });
    await expect(events.locator(".feed-row").first()).toContainText("puzzle_solve"); // newest on top
    await expect(page.getByRole("list", { name: /Server log/ })).toContainText("slow query");
    expect(api.calls.find((c) => c.path === "/live")!.query.level).toBe("info");

    // the server ends an open stream with "signedout" when the session or account ends
    api.liveBody = FakeAdmin.tick({ sessions: 1, players: 1, eventsPerMinute: 1, errorsPerMinute: 0 }, [], "event: signedout\ndata: {}\n\n");
    await page.getByLabel("Lowest log level").selectOption("warn");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    expect(api.calls.filter((c) => c.path === "/live").pop()!.query.level).toBe("warn");

    // a stream opened after the session expired gets a 401, which also leads to sign-in
    api.liveBody = FakeAdmin.tick({ sessions: 2, players: 2, eventsPerMinute: 5, errorsPerMinute: 0 }, []);
    await page.getByLabel("Username").fill("thinh");
    await page.getByLabel("Password").fill(api.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(tile("Sessions playing")).toHaveText("2");
    api.signedIn = false;
    await page.getByLabel("Lowest log level").selectOption("error");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  });

  test("on a phone the menu is a drawer, the page never scrolls sideways, and the dark theme holds", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const api = new FakeAdmin();
    await signIn(page, api);
    await expect(page.locator(".chart-card canvas").first()).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Admin pages" });
    await expect(nav).toBeHidden();
    await page.getByRole("button", { name: "Menu" }).click();
    await expect(nav).toBeVisible();
    await page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Dark" }).click();
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    await shot(page, "18-phone-menu-dark");
    await nav.getByRole("link", { name: "Puzzles & hints" }).click();
    await expect(nav).toBeHidden();
    await expect(page.locator(".page-head h1")).toHaveText("Puzzles & hints");

    for (const hash of ["#/overview", "#/puzzles", "#/settings", `#/players/${P1}`, "#/realtime"]) {
      await page.goto(`/admin${hash}`);
      await expect(page.locator(".page-body .loading")).toHaveCount(0);
      // how far the page sticks out, and the widest element doing it (for the message)
      const { over, culprit } = await page.evaluate(() => {
        const w = document.documentElement.clientWidth;
        let culprit = "";
        let right = w;
        for (const el of document.querySelectorAll("body *")) {
          const r = el.getBoundingClientRect();
          if (r.right > right && !el.closest(".side, .tbl-wrap, dialog")) {
            right = r.right;
            culprit = `${el.tagName.toLowerCase()}.${el.className}`;
          }
        }
        return { over: document.documentElement.scrollWidth - w, culprit };
      });
      expect(over, `${hash} scrolls sideways by ${over}px (${culprit})`).toBeLessThanOrEqual(0);
    }
    await page.goto("/admin#/overview");
    await expect(page.locator(".tile").first()).toBeVisible();
    await shot(page, "19-phone-overview-dark");
    // the theme choice survives a reload
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
  });
});
