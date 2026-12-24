import { defineConfig, devices } from '@playwright/test';
import { BASE, PORT, STATE } from './env.ts';

export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results/artifacts',
  globalSetup: './setup.ts',
  fullyParallel: false,
  workers: Number(process.env.E2E_WORKERS ?? 2),
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: '../../playwright-report' }]],
  use: { baseURL: BASE, locale: 'en-GB', timezoneId: 'America/New_York', trace: 'retain-on-failure', serviceWorkers: 'block' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 860 } } },
    { name: 'phone', use: { ...devices['Pixel 7'] }, testMatch: /(site|account|phone).*\.spec\.ts/ },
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
