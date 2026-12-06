import { defineConfig, devices } from '@playwright/test';

// VIBETOUR_E2E_PORT lets two checkouts run their e2e tests side by side (the demo server defaults to 5177).
const port = Number(process.env.VIBETOUR_E2E_PORT || 5177);

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 1280, height: 760 },
    launchOptions: {
      // Software WebGL so the renderer runs in headless CI.
      // No user gesture needed for Web Audio (the radio's equalizer test).
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
    },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 760 } } }],
  webServer: {
    // Build first so the e2e tests always exercise the current sources.
    command: 'node scripts/build.mjs && node scripts/serve-demo.mjs',
    url: `http://127.0.0.1:${port}/`,
    env: { PORT: String(port) },
    reuseExistingServer: !process.env.CI,
  },
});
