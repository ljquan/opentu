// Local-only synthetic scale measurements. No generated media or model requests.
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const out = process.env.AUDIT_OUTPUT || '/tmp/opentu-hardening-performance';
const baseURL = process.env.AUDIT_URL || 'http://127.0.0.1:7204/';
if (!['127.0.0.1', 'localhost'].includes(new URL(baseURL).hostname))
  throw new Error('Use a local preview server');
fs.mkdirSync(out, { recursive: true });
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const results = [];
  try {
    for (let run = 1; run <= 3; run++) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        serviceWorkers: 'block',
      });
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (['localhost', '127.0.0.1'].includes(url.hostname))
          return route.continue();
        return route.fulfill({ json: { success: true, data: [] } });
      });
      await context.addInitScript(() => {
        localStorage.setItem('opentu-canvas-resources-2026-10-seen', 'true');
        localStorage.setItem(
          'opentu:announcement-dismissed:muse-video-2-0',
          'true'
        );
      });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      console.log('Starting scale run', run);
      await page.goto(baseURL);
      await page.getByTestId('ai-input-textarea').waitFor();
      const canvas = page.locator('.board-host-svg').first();
      await canvas.click({ button: 'right', position: { x: 160, y: 180 } });
      await page
        .locator('.canvas-create-menu')
        .getByRole('menuitem', { name: '图片', exact: true })
        .click();
      await page.waitForFunction(
        () => window.__drawnixBoard?.children.length === 1
      );
      console.log('Draft ready');
      const insertion = await page.evaluate(async () => {
        const board = window.__drawnixBoard;
        const template = JSON.parse(JSON.stringify(board.children[0]));
        const start = performance.now();
        for (let index = 1; index < 200; index++) {
          const node = JSON.parse(JSON.stringify(template));
          node.id = `scale-${index}`;
          const x = (index % 20) * 300,
            y = Math.floor(index / 20) * 250;
          node.points = template.points.map(([px, py]) => [px + x, py + y]);
          board.apply({
            type: 'insert_node',
            path: [board.children.length],
            node,
          });
        }
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        );
        return {
          count: board.children.length,
          readyMs: performance.now() - start,
        };
      });
      console.log('Inserted', insertion);
      await page.mouse.move(700, 400);
      await page.evaluate(() => {
        window.__scaleFrames = [];
        window.__scaleSampling = true;
        let previous = performance.now();
        const tick = (now) => {
          window.__scaleFrames.push(now - previous);
          previous = now;
          if (window.__scaleSampling) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      for (let step = 0; step < 45; step++) {
        await page.mouse.wheel(step % 2 ? -60 : 60, 80);
        await page.waitForTimeout(16);
      }
      const frames = await page.evaluate(() => {
        window.__scaleSampling = false;
        return window.__scaleFrames;
      });
      frames.sort((a, b) => a - b);
      const result = {
        run,
        canvas200: {
          ...insertion,
          frameMedianMs: frames[Math.floor(frames.length / 2)],
          frameP95Ms: frames[Math.floor(frames.length * 0.95)],
          samples: frames.length,
        },
      };
      // Populate a disposable local IndexedDB library with 1,000 small metadata rows.
      await page.evaluate(async () => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('aitu-assets');
          request.onupgradeneeded = () =>
            request.result.createObjectStore('assets');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const transaction = db.transaction('assets', 'readwrite');
        for (let i = 0; i < 1000; i++)
          transaction.objectStore('assets').put(
            {
              id: `scale-asset-${i}`,
              type: 'IMAGE',
              source: 'LOCAL',
              name: `Scale asset ${i}`,
              mimeType: 'image/png',
              createdAt: Date.now() + i,
              size: 1,
              url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
              contentHash: `synthetic-${i}`,
            },
            `scale-asset-${i}`
          );
        await new Promise((resolve, reject) => {
          transaction.oncomplete = resolve;
          transaction.onerror = () => reject(transaction.error);
        });
        db.close();
      });
      const toolbar = page.getByRole('button', {
        name: '展开工具栏',
        exact: true,
      });
      if (await toolbar.isVisible()) await toolbar.click();
      console.log('Library seeded');
      const started = performance.now();
      await page
        .getByRole('radio', { name: '素材库', exact: true })
        .locator('..')
        .click();
      await page.getByTestId('media-library-grid').waitFor();
      await page
        .getByText('Scale asset 999', { exact: true })
        .first()
        .waitFor();
      result.assets1000 = { firstVisibleMs: performance.now() - started };
      results.push(result);
      console.log(JSON.stringify(result));
      fs.writeFileSync(
        `${out}/scale.json`,
        JSON.stringify(
          {
            browser: browser.version(),
            scenarios:
              '200 image draft nodes; 1000 metadata entries sharing a tiny inline image',
            samples: results,
          },
          null,
          2
        )
      );
      await context.close();
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
