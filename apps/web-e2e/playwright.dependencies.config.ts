import { defineConfig, devices } from '@playwright/test';
import { accessSync } from 'node:fs';
import { resolve } from 'node:path';

const browser = process.env.DEPENDENCY_BROWSER || 'chrome';
if (!['chrome', 'firefox', 'webkit'].includes(browser)) {
  throw new Error('DEPENDENCY_BROWSER must be chrome, firefox, or webkit');
}
const root = resolve(__dirname, '../..');
const dist = resolve(root, process.env.DEPENDENCY_DIST || 'dist/apps/web');
accessSync(resolve(dist, 'index.html'));
const port = process.env.DIRECTOR_PORT || '7215';
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './src/dependencies',
  timeout: 60000,
  expect: { timeout: 10000 },
  workers: 1,
  reporter: 'list',
  outputDir: `./test-results/dependencies-${browser}`,
  use: {
    ...(browser === 'firefox'
      ? devices['Desktop Firefox']
      : browser === 'webkit'
      ? devices['Desktop Safari']
      : { ...devices['Desktop Chrome'], channel: 'chrome' }),
    baseURL,
    serviceWorkers: 'block',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node apps/web-e2e/serve-production.mjs',
    cwd: root,
    env: { DIRECTOR_DIST: dist, DIRECTOR_PORT: port },
    url: baseURL,
    reuseExistingServer: false,
  },
});
