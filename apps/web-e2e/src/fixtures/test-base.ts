/**
 * Playwright 测试基类
 * 自动收集 console error/warning 日志：
 * - error 视为失败
 * - warning 记录为告警（不失败）
 */
import { test as base, expect, type ConsoleMessage } from '@playwright/test';

type ConsoleLogBucket = {
  errors: string[];
  warnings: string[];
  expectedErrors: RegExp[];
};

export const test = base.extend<{
  consoleLogs: ConsoleLogBucket;
  localRequestsOnly: void;
}>({
  localRequestsOnly: [
    async ({ context, baseURL }, use) => {
      // Public auxiliary GETs are deterministic; model requests must be mocked by the test.
      await context.route(/^https?:\/\//, async (route) => {
        const url = new URL(route.request().url());
        const proxyPaths = [
          '/api',
          '/oauth',
          '/v1',
          '/v1beta',
          '/v2',
          '/pg',
          '/async',
          '/mj',
          '/suno',
          '/kling',
          '/jimeng',
          '/fapiao',
          '/integration',
          '/mrmgr',
          '/fast',
          '/relax',
          '/turbo',
          '/default',
          '/async-results',
          '/local-async-image-requests',
          '/task-images',
          '/image-cache',
          '/log/get-request',
          '/internal/image-origin/health',
          '/get-async',
          '/livez',
          '/readyz',
        ];
        const appApi =
          baseURL &&
          url.origin === new URL(baseURL).origin &&
          (url.pathname.startsWith('/__opentu_tuzi') ||
            proxyPaths.some(
              (prefix) =>
                url.pathname === prefix || url.pathname.startsWith(`${prefix}/`)
            ));
        if (
          ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
          !appApi
        )
          return route.continue();
        if (route.request().method() === 'GET') {
          return route.fulfill({ json: { success: true, data: [] } });
        }
        await route.abort('blockedbyclient');
      });
      await use();
    },
    { auto: true },
  ],
  consoleLogs: [
    async ({ page }, use, testInfo) => {
      const logs: ConsoleLogBucket = {
        errors: [],
        warnings: [],
        expectedErrors: [],
      };

      const pendingErrors: Promise<void>[] = [];
      const onConsole = (msg: ConsoleMessage) => {
        const text = msg.text();
        if (msg.type() === 'error') {
          // Firefox's text() can reduce an Error argument to just "Error".
          // Retain its actual message so expected errors remain narrowly matched.
          pendingErrors.push(
            (async () => {
              let detail = text;
              try {
                const args = await Promise.all(
                  msg.args().map((arg) =>
                    arg.evaluate((value) => {
                      if (value instanceof Error) {
                        return {
                          error: true,
                          text: `${value.name}: ${value.message}\n${
                            value.stack || ''
                          }`,
                        };
                      }
                      return { error: false, text: String(value) };
                    })
                  )
                );
                if (args.some((arg) => arg.error))
                  detail = args.map((arg) => arg.text).join(' ');
              } catch {
                // A navigation may have destroyed the original JS handles.
                // Keep the browser's text instead of dropping the error.
              }
              logs.errors.push(`${detail} (${msg.location().url})`);
            })()
          );
          return;
        }
        if (msg.type() === 'warning') {
          logs.warnings.push(text);
        }
      };

      const onPageError = (error: Error) => {
        logs.errors.push(error.message);
      };

      page.on('console', onConsole);
      page.on('pageerror', onPageError);

      await use(logs);

      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      await Promise.all(pendingErrors);

      if (logs.warnings.length > 0) {
        await testInfo.attach('console-warnings', {
          body: JSON.stringify(logs.warnings, null, 2),
          contentType: 'application/json',
        });
      }

      for (const expected of logs.expectedErrors) {
        expect(
          logs.errors.some((message) => expected.test(message)),
          `Expected console error: ${expected}`
        ).toBe(true);
      }
      const unexpectedErrors = logs.errors.filter(
        (message) =>
          !logs.expectedErrors.some((expected) => expected.test(message))
      );
      if (unexpectedErrors.length > 0) {
        await testInfo.attach('console-errors', {
          body: JSON.stringify(logs.errors, null, 2),
          contentType: 'application/json',
        });
        throw new Error(
          `检测到 console error: ${unexpectedErrors.join(' | ')}`
        );
      }
    },
    { auto: true },
  ],
});

export { expect };
