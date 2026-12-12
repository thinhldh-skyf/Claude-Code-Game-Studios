// Playwright: plays Chapter 1 end to end against a fresh local server (see
// tools/ci/test-server.sh). Run: npm run test:e2e (from web/).
import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.HN_TEST_PORT ?? 8099);

export default defineConfig({
  testDir: "../tests/integration",
  timeout: 180_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1280, height: 720 },
    locale: "vi-VN",
    reducedMotion: "reduce", // no fades to wait for
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{
    name: "chromium",
    use: {
      ...devices["Desktop Chrome"],
      viewport: { width: 1280, height: 720 },
      // A fake audio output instead of the host's sound server. Otherwise every
      // browser's audio service connects to PulseAudio (on WSL: WSLg's one shared
      // /mnt/wslg/PulseServer), and when several workers open streams at once the
      // first `new AudioContext()` after a click — the ambient bed on entering a
      // scene — blocks the page's main thread for 5 s or more, so helpers time out
      // right after "Chơi mới". WebAudio still runs (currentTime advances), silently.
      launchOptions: { args: ["--disable-audio-output"] },
    },
  }],
  webServer: {
    command: "sh ../tools/ci/test-server.sh",
    url: `http://localhost:${PORT}/play`,
    timeout: 180_000,
    reuseExistingServer: false,
    env: { HN_TEST_PORT: String(PORT) },
  },
});
