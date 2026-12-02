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
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 720 } } }],
  webServer: {
    command: "sh ../tools/ci/test-server.sh",
    url: `http://localhost:${PORT}/play`,
    timeout: 180_000,
    reuseExistingServer: false,
    env: { HN_TEST_PORT: String(PORT) },
  },
});
