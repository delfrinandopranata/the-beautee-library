import { defineConfig, devices } from '@playwright/test';
import { BASE, GALLERY, GALLERY_PORT, PORT, STATE } from './env.ts';

export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results/artifacts',
  globalSetup: './setup.ts',
  fullyParallel: false,
  workers: Number(process.env.E2E_WORKERS ?? 2),
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  // Pictures are renewed on purpose with `pnpm baselines`, never as a side effect of a test run.
  updateSnapshots: 'none',
  snapshotPathTemplate: '{testDir}/baselines/{arg}{ext}',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled', caret: 'hide' } },
  reporter: [['list'], ['html', { open: 'never', outputFolder: '../../playwright-report' }]],
  use: { baseURL: BASE, locale: 'en-GB', timezoneId: 'America/New_York', trace: 'retain-on-failure', serviceWorkers: 'block' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 860 } } },
    { name: 'phone', use: { ...devices['Pixel 7'] }, testMatch: /(site|account|phone).*\.spec\.ts/ },
  ],
  webServer: [
    {
      command: `pnpm --filter @tbl/web exec vite --port ${GALLERY_PORT} --strictPort`,
      cwd: '../..',
      url: GALLERY,
      timeout: 60_000,
      reuseExistingServer: false,
      // Vite notes that it is running and removes the note only when it is asked to stop.
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
    },
    {
      command: `node scripts/dev.mjs --port ${PORT} --state "${STATE}/db" --fresh`,
      cwd: '../..',
      url: `${BASE}/v1/health`,
      timeout: 120_000,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
    },
  ],
});
