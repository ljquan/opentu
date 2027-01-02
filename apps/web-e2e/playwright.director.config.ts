import { defineConfig, devices } from '@playwright/test';
import { workspaceRoot } from '@nx/devkit';
import { accessSync } from 'node:fs';
import { join } from 'node:path';

const browserName = process.env['DIRECTOR_BROWSER'] || 'chrome';
if (!['chrome', 'msedge', 'firefox', 'webkit'].includes(browserName)) {
  throw new Error(
    'DIRECTOR_BROWSER must be chrome, msedge, firefox, or webkit'
  );
}
const browserDevice =
  browserName === 'firefox'
    ? devices['Desktop Firefox']
    : browserName === 'webkit'
    ? devices['Desktop Safari']
    : { ...devices['Desktop Chrome'], channel: browserName };
// Production tests interact at the HTTP/UI boundary and need no Vite /@fs imports.
const production = process.env['DIRECTOR_PRODUCTION'] === '1';
const https = production && process.env['DIRECTOR_HTTPS'] === '1';
if (production) accessSync(join(workspaceRoot, 'dist/apps/web/index.html'));
const baseURL = production
  ? `${https ? 'https' : 'http'}://127.0.0.1:7203`
  : 'http://localhost:7202';
// Dedicated server prevents a different worktree on the usual port being tested.
export default defineConfig({
  testDir: './src/smoke',
  testMatch: production
    ? /(?:canvas-director|smoke|release-assets|mobile-chat-entry|console-gate|mermaid-rendering|asset-migration-browser)\.spec\.ts$/
    : /(?:canvas-director|canvas-menu|release-assets)\.spec\.ts$/,
  grep: production ? /@production|@smoke|console gate/ : undefined,
  timeout: 45000,
  expect: { timeout: 10000 },
  workers: 1,
  reporter: 'list',
  outputDir:
    './test-results/director-' +
    (production ? 'production-' : '') +
    browserName,
  use: {
    ...browserDevice,
    launchOptions:
      browserName === 'msedge' && process.env['DIRECTOR_EDGE_PATH']
        ? { executablePath: process.env['DIRECTOR_EDGE_PATH'] }
        : undefined,
    baseURL,
    ignoreHTTPSErrors: https,
    serviceWorkers: production ? 'block' : 'allow',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: production
      ? 'node apps/web-e2e/serve-production.mjs'
      : 'node apps/web-e2e/serve-director.mjs',
    url: baseURL,
    ignoreHTTPSErrors: https,
    cwd: workspaceRoot,
    reuseExistingServer: false,
    timeout: 120000,
  },
});
