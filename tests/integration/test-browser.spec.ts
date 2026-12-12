// The browser the e2e tests drive. Its audio goes to a fake output, not the host's
// sound server: with the real one (WSLg's shared PulseAudio on WSL), parallel workers
// made the first `new AudioContext()` after "Chơi mới" block the page's main thread
// for 5 s or more, so helpers that call window.__hn timed out. See playwright.config.ts.
//
// Run: cd web && npm run test:e2e -- test-browser
import { test, expect } from "@playwright/test";

test("the test browser uses a fake audio output and WebAudio still runs", async ({ page, browser }) => {
  // Arrange
  const cdp = await browser.newBrowserCDPSession();
  await page.setContent("<button>go</button>");
  await page.click("button"); // user activation, so the context starts running

  // Act
  const { arguments: argv } = (await cdp.send("Browser.getBrowserCommandLine")) as { arguments: string[] };
  const audio = await page.evaluate(async () => {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    osc.connect(ctx.destination);
    osc.start();
    await new Promise((r) => setTimeout(r, 400));
    const out = { state: ctx.state, time: ctx.currentTime };
    await ctx.close();
    return out;
  });

  // Assert
  expect(argv).toContain("--disable-audio-output");
  expect(audio.state).toBe("running");
  expect(audio.time).toBeGreaterThan(0.1);
});
