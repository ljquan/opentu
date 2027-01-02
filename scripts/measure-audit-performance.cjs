const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const out = process.env.AUDIT_OUTPUT || '/tmp/opentu-hardening-performance';
fs.mkdirSync(out, { recursive: true });
const baseUrl = process.env.AUDIT_URL || 'http://127.0.0.1:7204/';
if (!['127.0.0.1', 'localhost'].includes(new URL(baseUrl).hostname))
  throw new Error('Use a local preview server');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const results = [];
  for (const profile of [
    { name: 'desktop', width: 1440, height: 900, count: 3 },
    { name: 'cpu4-network', width: 1440, height: 900, count: 3, slow: true },
    { name: 'mobile360', width: 360, height: 640, count: 1 },
    { name: 'mobile390', width: 390, height: 844, count: 1 },
    { name: 'tablet768', width: 768, height: 1024, count: 1 },
  ].filter((p) => !process.env.AUDIT_MOBILE_ONLY || p.width <= 768))
    for (let run = 1; run <= profile.count; run++) {
      const context = await browser.newContext({
        viewport: { width: profile.width, height: profile.height },
        serviceWorkers: 'block',
      });
      let blockedExternal = 0;
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (
          url.hostname === '127.0.0.1' ||
          url.protocol === 'data:' ||
          url.protocol === 'blob:'
        )
          return route.continue();
        blockedExternal++;
        return route.abort();
      });
      await context.addInitScript(() => {
        window.__auditMetrics = { longTasks: [], lcp: 0, cls: 0 };
        new PerformanceObserver((list) => {
          for (const e of list.getEntries())
            window.__auditMetrics.longTasks.push({
              start: e.startTime,
              duration: e.duration,
            });
        }).observe({ type: 'longtask', buffered: true });
        new PerformanceObserver((list) => {
          for (const e of list.getEntries())
            window.__auditMetrics.lcp = e.startTime;
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        new PerformanceObserver((list) => {
          for (const e of list.getEntries())
            if (!e.hadRecentInput) window.__auditMetrics.cls += e.value;
        }).observe({ type: 'layout-shift', buffered: true });
      });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (e) => pageErrors.push(e.message));
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
      if (profile.slow) {
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        await cdp.send('Network.emulateNetworkConditions', {
          offline: false,
          latency: 150,
          downloadThroughput: (1.6 * 1024 * 1024) / 8,
          uploadThroughput: (750 * 1024) / 8,
        });
      }
      const result = {
        profile: profile.name,
        run,
        viewport: { width: profile.width, height: profile.height },
      };
      try {
        await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
        await page
          .locator('.board-host-svg')
          .first()
          .waitFor({ state: 'visible', timeout: 90000 });
        result.canvasVisibleMs = await page.evaluate(() => performance.now());
        await page
          .getByTestId('ai-input-textarea')
          .waitFor({ state: 'visible', timeout: 90000 });
        result.inputVisibleMs = await page.evaluate(() => performance.now());
        await page.waitForTimeout(700);
        result.startup = await page.evaluate(() => ({
          ...window.__auditMetrics,
          canvasReady: performance
            .getEntriesByName('opentu:canvas-ready')
            .map((e) => e.startTime),
          paints: performance
            .getEntriesByType('paint')
            .map((e) => ({ name: e.name, time: e.startTime })),
          resources: performance
            .getEntriesByType('resource')
            .filter((e) => new URL(e.name).hostname === '127.0.0.1')
            .reduce(
              (a, e) => ({
                count: a.count + 1,
                decoded: a.decoded + e.decodedBodySize,
                encoded: a.encoded + e.encodedBodySize,
              }),
              { count: 0, decoded: 0, encoded: 0 }
            ),
        }));
        for (const name of ['不再提示', '知道了']) {
          const b = page.getByRole('button', { name, exact: true });
          if (await b.isVisible().catch(() => false)) await b.click();
        }
        const expandToolbar = page.getByRole('button', {
          name: '展开工具栏',
          exact: true,
        });
        if (await expandToolbar.isVisible().catch(() => false))
          await expandToolbar.click();
        const start = performance.now();
        await page
          .getByRole('button', { name: '展开对话', exact: true })
          .click();
        await page.getByTestId('chat-drawer').waitFor({ state: 'visible' });
        result.chatVisibleMs = performance.now() - start;
        await page.waitForTimeout(500);
        result.layout = await page.evaluate(() => {
          const rect = (selector) => {
            const e = document.querySelector(selector);
            if (!e) return null;
            const r = e.getBoundingClientRect();
            return {
              x: r.x,
              y: r.y,
              width: r.width,
              height: r.height,
              right: r.right,
              bottom: r.bottom,
            };
          };
          return {
            viewport: innerWidth,
            scrollWidth: document.documentElement.scrollWidth,
            drawer: rect('[data-testid="chat-drawer"]'),
            textarea: rect('.enhanced-chat-input__textarea'),
          };
        });
        if (run === 1)
          await page.screenshot({
            path: `${out}/${profile.name}.png`,
            fullPage: false,
          });
      } catch (e) {
        result.error = String(e);
        await page.screenshot({ path: `${out}/${profile.name}-error.png` });
      }
      result.blockedExternal = blockedExternal;
      result.pageErrors = pageErrors;
      results.push(result);
      fs.writeFileSync(
        `${out}/performance${
          process.env.AUDIT_MOBILE_ONLY ? '-mobile' : ''
        }.json`,
        JSON.stringify(
          { browser: browser.version(), samples: results },
          null,
          2
        )
      );
      console.log(
        profile.name,
        run,
        result.canvasVisibleMs,
        result.inputVisibleMs,
        result.chatVisibleMs,
        result.error || 'ok'
      );
      await context.close();
    }
  await browser.close();
})();
