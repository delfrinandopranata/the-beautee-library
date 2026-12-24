import { defineConfig, devices } from '@playwright/test';
import { BASE, PORT, STATE } from '../e2e/env.ts';

/**
 * Layout first, pictures second. The picture project depends on the layout project, so Playwright does not
 * even start it, and cannot write a new baseline, while a checkout button is out of reach.
 */
export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results/visual',
  globalSetup: '../e2e/setup.ts',
  fullyParallel: false,
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [['list']],
  snapshotPathTemplate: '{testDir}/baseline/{arg}{ext}',
  // A missing picture is a failure. Only an explicit update writes one.
  updateSnapshots: 'none',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.001, animations: 'disabled', caret: 'hide', scale: 'css' } },
  use: {
    ...devices['Desktop Chrome'],
    baseURL: BASE,
    locale: 'en-GB',
    timezoneId: 'Asia/Jakarta',
    contextOptions: { reducedMotion: 'reduce' },
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'layout', testMatch: 'layout.spec.ts' },
    { name: 'pictures', testMatch: 'pictures.spec.ts', dependencies: ['layout'] },
  ],
  webServer: {
    command: `node scripts/dev.mjs --port ${PORT} --state "${STATE}/db" --fresh`,
    cwd: '../..',
    url: `${BASE}/v1/health`,
    timeout: 120_000,
    reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
  },
});
