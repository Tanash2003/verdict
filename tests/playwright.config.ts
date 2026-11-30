// QA suite config (qa owns tests/). Run from the repo root:
//   npx playwright test -c tests
// Projects:
//   contract  Node-only checks against the hosted Supabase project (CONTRACTS.md §3, §4, §8)
//   spike     extraction accuracy (CONTRACTS.md §9); runs only with RUN_SPIKE=1
//   iphone    UI e2e in WebKit at 390x844 (CONTRACTS.md §10, HANDOFF screens)
import { defineConfig, devices } from '@playwright/test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const envFile = resolve(ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const PORT = Number(process.env.QA_PORT ?? 5173);
const BASE_URL = process.env.QA_BASE_URL ?? `http://localhost:${PORT}`;
const needsWebServer = !process.env.QA_BASE_URL && !process.env.QA_NO_WEBSERVER;

export default defineConfig({
  testDir: '.',
  outputDir: resolve(ROOT, 'test-results'),
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 2,
  reporter: [['list'], ['html', { outputFolder: resolve(ROOT, 'playwright-report'), open: 'never' }]],
  globalTeardown: './global-teardown.ts',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'contract',
      testMatch: /contract\/.*\.spec\.ts/,
    },
    {
      name: 'spike',
      testMatch: /spike\/.*\.spec\.ts/,
      timeout: 10 * 60_000,
    },
    {
      name: 'iphone',
      testMatch: /e2e\/.*\.spec\.ts/,
      use: {
        ...devices['iPhone 14'],
        browserName: 'webkit',
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: needsWebServer
    ? {
        command: 'npm run dev -- --port ' + PORT + ' --strictPort',
        cwd: ROOT,
        url: BASE_URL,
        reuseExistingServer: true,
        timeout: 60_000,
      }
    : undefined,
});
