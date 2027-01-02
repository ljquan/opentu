import { test, expect } from '../fixtures/test-base';

test('@production 调试页可加载原路径的备份模块并识别历史版本', async ({
  page,
}) => {
  await page.goto('/sw-debug.html', { waitUntil: 'domcontentloaded' });
  const result = await page.evaluate(async () => {
    const base = new URL('/sw-debug/shared/', location.href);
    const core = await import(new URL('backup-core.js', base).href);
    const parts = await import(
      new URL('backup-part-manager-core.js', base).href
    );
    return {
      manager: typeof parts.SharedBackupPartManager,
      versions: [1, 2, 3, 4, 5].map((version) => {
        try {
          return core.validateBackupManifest({
            signature: 'aitu-backup',
            version,
          }).version;
        } catch {
          return null;
        }
      }),
    };
  });
  expect(result).toEqual({
    manager: 'function',
    versions: [null, 2, 3, 4, null],
  });
});

test('@production 调试页只读检查不创建空数据库且保留已有配置', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/sw-debug.html', { waitUntil: 'domcontentloaded' });
  const inspected = await page.evaluate(async () => {
    const helper = await import(new URL('/sw-debug/crypto-helper.js', location.href).href);
    const storage = await import(new URL('/sw-debug/indexeddb.js', location.href).href);
    await helper.getSyncConfig();
    await helper.getLocalBoards();
    await storage.openIDB('aitu-workspace', 'boards');
    const diagnosis = await helper.diagnoseDatabase('aitu-storage');
    return {
      diagnosis,
      // WebKit can enumerate version-0 placeholders after an aborted first open.
      // A committed empty v1 database must still fail this check.
      committedNames: (await indexedDB.databases())
        .filter((db) => db.version !== 0)
        .map((db) => db.name),
    };
  });
  expect(inspected.diagnosis).toEqual({ name: 'aitu-storage', version: 0, stores: {} });
  expect(inspected.committedNames).not.toContain('aitu-storage');
  expect(inspected.committedNames).not.toContain('aitu-workspace');
  const existingConfig = await page.evaluate(async () => {
    let previousVersion: number | undefined;
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('aitu-storage', 1);
      request.onupgradeneeded = (event) => {
        previousVersion = event.oldVersion;
        request.result.createObjectStore('data', { keyPath: 'key' });
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction('data', 'readwrite');
        transaction.objectStore('data').put({ key: 'github_sync_config', value: { testMarker: 'existing' } });
        transaction.oncomplete = () => { db.close(); resolve(); };
        transaction.onerror = () => { db.close(); reject(transaction.error); };
      };
    });
    const helper = await import(new URL('/sw-debug/crypto-helper.js', location.href).href);
    return { previousVersion, config: await helper.getSyncConfig() };
  });
  expect(existingConfig).toEqual({ previousVersion: 0, config: { testMarker: 'existing' } });
  await page.goto('/');
  await expect(page.getByTestId('ai-input-textarea')).toBeVisible();
  expect(pageErrors.filter((message) => /object store|transaction/i.test(message))).toEqual([]);
});

if (process.env['DIRECTOR_PRODUCTION'] === '1') {
  test.describe('正式构建的缓存与画板', () => {
    test.use({ serviceWorkers: 'allow' });
    for (const upgrade of [false, true]) {
      const scenario = upgrade
        ? '等待中的缓存服务经确认后接管并保留原草稿'
        : '首次安装后接管页面且刷新保留草稿';
      test(`@production ${scenario}`, async ({ page }) => {
        await page.addInitScript(() => {
          localStorage.setItem('opentu-canvas-resources-2026-10-seen', 'true');
          const postMessage = ServiceWorker.prototype.postMessage;
          ServiceWorker.prototype.postMessage = function (this: ServiceWorker, ...args: Parameters<ServiceWorker['postMessage']>) {
            if (['FORCE_UPGRADE', 'COMMIT_UPGRADE', 'SKIP_WAITING'].includes(args[0]?.type)) {
              sessionStorage.setItem('test-upgrade-command', args[0].type);
            }
            return Reflect.apply(postMessage, this, args);
          } as ServiceWorker['postMessage'];
        });
        // The lifecycle check needs no live community QR service. Seed a real
        // image cache entry because SW-owned fetches bypass WebKit page routing.
        await page.goto('/sw-debug.html', { waitUntil: 'domcontentloaded' });
        await page.evaluate(async () => {
          const url = 'https://nav.ourzhishi.top/api/assets/public/b846510b-d3c7-489c-94c9-de04038e110b';
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 1;
          const blob = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob((value) => value ? resolve(value) : reject(new Error('Missing fixture PNG')));
          });
          const cache = await caches.open('drawnix-images');
          await cache.put(url, new Response(blob, { headers: { 'Content-Type': 'image/png' } }));
          const stored = await cache.match(url);
          if (!stored || (await stored.arrayBuffer()).byteLength !== blob.size) {
            throw new Error('Lifecycle image fixture could not be persisted');
          }
        });
        if (upgrade) {
          // A distinct script URL exercises the browser's update lifecycle using
          // the same build, without changing the release bundle on disk.
          await page.evaluate(async () => {
            await navigator.serviceWorker.register('/sw.js?previous=1');
            await navigator.serviceWorker.ready;
          });
          // ready may resolve while the old worker is still activating. Build
          // an actually active baseline before navigating into the update.
          await expect.poll(async () => page.evaluate(async () =>
            (await navigator.serviceWorker.getRegistration())?.active?.state
          ), { timeout: 30000 }).toBe('activated');
        }
        await page.goto('/?sw=1');
        await expect.poll(async () => page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration();
          return {
            controllerState: navigator.serviceWorker.controller?.state ?? null,
            controllerURL: navigator.serviceWorker.controller?.scriptURL ?? null,
            active: registration?.active?.scriptURL ?? null,
            activeState: registration?.active?.state ?? null,
            waiting: registration?.waiting?.scriptURL ?? null,
            installing: registration?.installing?.scriptURL ?? null,
          };
        }), { timeout: 30000 }).toMatchObject({ controllerState: 'activated' });
        const canvas = page.locator('.board-host-svg').first();
        await expect(canvas).toBeVisible();
        // Keep the click between the left toolbar and the empty-board inspiration cards.
        await canvas.click({ button: 'right', position: { x: 160, y: 180 } });
        await page
          .locator('.canvas-create-menu')
          .getByRole('menuitem', { name: '图片' })
          .click();
        const imageIds = () =>
          page.evaluate(() => {
            const board = (
              window as Window & {
                __drawnixBoard?: {
                  children: {
                    id: string;
                    generationNode?: { generationType: string };
                  }[];
                };
              }
            ).__drawnixBoard;
            return (
              board?.children
                .filter(
                  (node) => node.generationNode?.generationType === 'image'
                )
                .map((node) => node.id) ?? []
            );
          });
        await expect.poll(imageIds).toHaveLength(1);
        const ids = await imageIds();
        if (upgrade) {
          await page.waitForFunction(async () => {
            const registration =
              await navigator.serviceWorker.getRegistration();
            return registration?.waiting?.state === 'installed';
          });
          const state = await page.evaluate(async () => {
            const registration =
              await navigator.serviceWorker.getRegistration();
            const waiting = registration?.waiting;
            if (!waiting) throw new Error('未找到等待确认的缓存服务');
            const previous = navigator.serviceWorker.controller?.scriptURL;
            return new Promise((resolve) => {
              function onMessage(event: MessageEvent) {
                if (
                  event.source !== waiting ||
                  event.data?.type !== 'SW_VERSION_STATE'
                )
                  return;
                navigator.serviceWorker.removeEventListener(
                  'message',
                  onMessage
                );
                resolve({
                  previous,
                  next: waiting?.scriptURL,
                  status: event.data.upgradeState,
                });
              }
              navigator.serviceWorker.addEventListener('message', onMessage);
              waiting.postMessage({ type: 'GET_VERSION_STATE' });
            });
          });
          expect(state).toEqual({
            previous: expect.stringMatching(/\/sw\.js\?previous=1$/),
            next: expect.stringMatching(/\/sw\.js$/),
            status: 'ready',
          });
          await expect.poll(imageIds).toEqual(ids);
          expect(await page.evaluate(() => sessionStorage.getItem('test-upgrade-command'))).toBeNull();
          await Promise.all([
            page.waitForEvent('load'),
            page.evaluate(() => {
              window.dispatchEvent(new Event('user-confirmed-upgrade'));
            }),
          ]);
          expect(await page.evaluate(() => sessionStorage.getItem('test-upgrade-command'))).toBe('COMMIT_UPGRADE');
        } else {
          await page.reload();
        }
        await expect(canvas).toBeVisible();
        await expect.poll(imageIds).toEqual(ids);
        expect(
          await page.evaluate(
            () => navigator.serviceWorker.controller?.scriptURL
          )
        ).toMatch(/\/sw\.js$/);
      });
    }
  });
}

for (const [width, height] of [
  [320, 568],
  [375, 667],
  [640, 360],
]) {
  test(`@production ${width}×${height} 画布输入框可编辑且与工具栏分离`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    const input = page.getByTestId('ai-input-textarea');
    const bar = page.getByTestId('ai-input-bar');
    const rail = page.locator('.unified-toolbar');
    await expect(input).toBeVisible({ timeout: 30000 });
    await expect(rail).toBeVisible();
    await expect
      .poll(async () => {
        const [a, b, c] = await Promise.all([
          bar.boundingBox(),
          rail.boundingBox(),
          input.boundingBox(),
        ]);
        return (
          !!a &&
          !!b &&
          !!c &&
          a.x >= b.x + b.width &&
          a.x + a.width <= width + 1 &&
          c.height >= 32 &&
          c.y + c.height <= height
        );
      })
      .toBe(true);
    await input.click();
    await page.keyboard.insertText('测试草稿');
    await expect
      .poll(() =>
        input.evaluate((node) =>
          node instanceof HTMLTextAreaElement ? node.value : node.textContent
        )
      )
      .toContain('测试草稿');
  });
}
