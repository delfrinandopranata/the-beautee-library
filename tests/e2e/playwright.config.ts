import { defineConfig, devices } from '@playwright/test';
import { BASE, PORT, STATE } from './env.ts';

/**
 * The guest flow in the other browser engines. Set E2E_BROWSERS=all where Firefox and WebKit are
 * installed, as CI does. Offline use is left out because Playwright only drives service workers in Chromium.
 */
const flow = { testMatch: 'site.spec.ts', grepInvert: /TBL-006/ };
// Each has a network address of its own, because holds are limited for each address.
const from = (n: number) => ({ extraHTTPHeaders: { 'CF-Connecting-IP': `10.20.0.${n}` } });
const others = [
  { name: 'firefox', ...flow, use: { ...devices['Desktop Firefox'], ...from(1) } },
  { name: 'webkit', ...flow, use: { ...devices['Desktop Safari'], ...from(2) } },
  { name: 'webkit-phone', ...flow, use: { ...devices['iPhone 15'], ...from(3) } },
];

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
    ...(process.env.E2E_BROWSERS === 'all' ? others : []),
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
