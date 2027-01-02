// Real browser storage and real compiled services; local HTTP price fixture only.
const { chromium, webkit, firefox, expect } = require('@playwright/test');
const { createServer } = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const root = path.resolve('dist/storage-acceptance');
const browserName = process.env.ACCEPTANCE_BROWSER || 'chrome';
const output =
  process.env.ACCEPTANCE_OUTPUT ||
  `/tmp/integration-storage-${browserName}.json`;
const pricingResponse = {
  success: true,
  group_ratio: { default: 1 },
  group_model_pricing: {
    default: {
      billing_expr: {
        'gpt-image-2.6-flare':
          'v2: tier("4K", output_image_count * 0.3) : tier("2K", output_image_count * 0.228571428571) : tier("1K", output_image_count * 0.171428571429)',
      },
    },
  },
  data: [
    {
      model_name: 'gpt-image-2.6-flare',
      quota_type: 1,
      model_ratio: 0,
      model_price: 0,
      enable_groups: ['default'],
    },
  ],
};
let pricingRequests = 0;
const server = createServer(
  {
    key: fs.readFileSync(process.env.ACCEPTANCE_TLS_KEY),
    cert: fs.readFileSync(process.env.ACCEPTANCE_TLS_CERT),
  },
  async (req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (
      process.env.ACCEPTANCE_LIVE_PRICING === '1' &&
      pathname === '/__opentu_tuzi_session__/api/pricing' &&
      req.method === 'GET' &&
      !req.headers.authorization
    ) {
      try {
        const upstream = await fetch('https://api.tu-zi.com/api/pricing', {
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        });
        res.writeHead(upstream.status, { 'Content-Type': 'application/json' });
        res.end(await upstream.text());
      } catch {
        res.writeHead(502).end();
      }
      return;
    }
    if (pathname === '/fixture/pricing') {
      pricingRequests++;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(pricingResponse));
      return;
    }
    if (pathname === '/empty.html') {
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><body>Storage acceptance</body>');
      return;
    }
    const target = path.resolve(root, '.' + pathname);
    if (!target.startsWith(root + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    try {
      res.setHeader(
        'Content-Type',
        target.endsWith('.js')
          ? 'text/javascript'
          : target.endsWith('.css')
          ? 'text/css'
          : 'text/html'
      );
      res.end(fs.readFileSync(target));
    } catch {
      res.writeHead(404).end();
    }
  }
);
const results = [];
let browser;
async function seedAssets(page, count = 2) {
  return page.evaluate(async (count) => {
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open('aitu-assets');
      r.onupgradeneeded = () => r.result.createObjectStore('assets');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(new Error('IDB request: ' + r.error));
    });
    const rows = [];
    for (let i = 0; i < count; i++) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = i % 2 ? 'blue' : 'red';
      ctx.fillRect(0, 0, 64, 64);
      // Keep every PNG distinct so content deduplication cannot reduce the
      // number of cross-database Blob migrations exercised by a large library.
      ctx.fillStyle = `rgb(${i % 256}, ${Math.floor(i / 256) % 256}, 0)`;
      ctx.fillRect(0, 0, 1, 1);
      const blobData = await new Promise((resolve) => canvas.toBlob(resolve));
      rows.push({
        id: `old-${i}`,
        type: 'IMAGE',
        source: 'LOCAL',
        name: `保留名称${i}`,
        size: blobData.size,
        mimeType: 'image/png',
        createdAt: 1700000000000 + i,
        blobData,
        category: 'CHARACTER',
        characterMeta: { name: `角色${i}` },
      });
    }
    const tx = db.transaction('assets', 'readwrite');
    for (const row of rows) tx.objectStore('assets').put(row, row.id);
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = (event) =>
        reject(
          new Error(
            'Seed transaction: ' + event.target.error + ' / ' + tx.error
          )
        );
      tx.onabort = () => reject(new Error('Seed aborted: ' + tx.error));
    });
    db.close();
    localStorage.setItem('drawnix_asset_migration_v4', 'done');
    return Promise.all(
      rows.map(async (row) => ({
        id: row.id,
        name: row.name,
        character: row.characterMeta.name,
        bytes: Array.from(new Uint8Array(await row.blobData.arrayBuffer())),
      }))
    );
  }, count);
}
async function rawAssets(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open('aitu-assets');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(new Error('IDB request: ' + r.error));
    });
    const rows = await new Promise((resolve, reject) => {
      const r = db.transaction('assets').objectStore('assets').getAll();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(new Error('IDB request: ' + r.error));
    });
    db.close();
    return rows.map((row) => ({
      id: row.id,
      legacy: row.blobData instanceof Blob,
      name: row.name,
      url: row.url,
      size: row.size,
      character: row.characterMeta.name,
    }));
  });
}
(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `https://127.0.0.1:${server.address().port}`;
  if (browserName !== 'webkit')
    browser = await { chrome: chromium, firefox }[browserName].launch(
      browserName === 'chrome' ? { channel: 'chrome' } : {}
    );
  async function scenario(name, run, allowedErrors = []) {
    // WebKit ephemeral/private contexts reject native IDB Blob writes before
    // application code runs. Use a fresh disposable persistent profile instead.
    const profile =
      browserName === 'webkit'
        ? fs.mkdtempSync(path.join(os.tmpdir(), 'opentu-storage-webkit-'))
        : null;
    const context = profile
      ? await webkit.launchPersistentContext(profile, {
          headless: true,
          serviceWorkers: 'block',
          ignoreHTTPSErrors: true,
        })
      : await browser.newContext({
          serviceWorkers: 'block',
          ignoreHTTPSErrors: true,
        });
    const errors = [],
      outgoing = [];
    await context.route(/^https?:\/\//, (route) => {
      if (new URL(route.request().url()).origin === origin)
        return route.continue();
      if (
        process.env.ACCEPTANCE_LIVE_PRICING === '1' &&
        route.request().url() === 'https://api.tu-zi.com/api/pricing' &&
        route.request().method() === 'GET' &&
        !route.request().headers().authorization
      )
        return route.continue();
      outgoing.push(route.request().method());
      return route.abort('blockedbyclient');
    });
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      await page.goto(`${origin}/empty.html`);
      const load = async (version) => {
        await page.goto(`${origin}/${version}/index.html`);
        await page.waitForSelector('body[data-ready=true]', {
          state: 'attached',
        });
      };
      const verification = await run({ page, context, load, origin });
      expect(outgoing).toEqual([]);
      expect(
        errors.filter(
          (error) => !allowedErrors.some((pattern) => pattern.test(error))
        )
      ).toEqual([]);
      results.push({ name, passed: true, ...verification });
    } catch (error) {
      results.push({
        name,
        passed: false,
        error: String(error),
        stack: error.stack,
        errors,
      });
    } finally {
      await context.close();
      if (profile) {
        const result = results.at(-1);
        if (
          result?.passed === false &&
          process.env.ACCEPTANCE_KEEP_FAILED_PROFILE === '1'
        ) {
          // Preserve the synthetic test data for native Blob-file diagnosis.
          result.profile = profile;
          result.origin = origin;
        } else {
          fs.rmSync(profile, { recursive: true, force: true });
        }
      }
    }
    console.log(JSON.stringify(results.at(-1)));
  }
  for (const mode of [
    'normal',
    'mixed-cache-idb',
    'idb-only',
    'idb-only-large-library',
    'paused-retry',
    'metadata-abort',
    'rollback-during-partial-migration',
  ].filter(
    (mode) =>
      !process.env.ACCEPTANCE_MODE || process.env.ACCEPTANCE_MODE === mode
  )) {
    await scenario(
      `migration-${mode}`,
      async ({ page, context, load }) => {
        const largeLibrary = mode === 'idb-only-large-library';
        if (mode === 'idb-only' || largeLibrary)
          await context.addInitScript(() =>
            Object.defineProperty(window, 'caches', { value: undefined })
          );
        const originals = await seedAssets(page, largeLibrary ? 200 : 2);
        await load('current');
        await page.evaluate(async (mode) => {
          if (mode === 'mixed-cache-idb') {
            const original = Cache.prototype.put;
            let writes = 0;
            Cache.prototype.put = function (...args) {
              if (++writes === 2)
                return Promise.reject(
                  new DOMException(
                    'Acceptance storage unavailable',
                    'QuotaExceededError'
                  )
                );
              return original.apply(this, args);
            };
          }
          if (['metadata-abort', 'rollback-during-partial-migration'].includes(mode)) {
            const original = IDBObjectStore.prototype.put;
            let aborted = false;
            IDBObjectStore.prototype.put = function (value, ...args) {
              const request = original.call(this, value, ...args);
              if (this.name === 'assets' && value.url && !aborted) {
                aborted = true;
                this.transaction.abort();
              }
              return request;
            };
          }
          if (mode === 'paused-retry')
            await window.acceptance.cache.clearAllCache({
              keepWritesPaused: true,
            });
          await Promise.all([
            window.acceptance.assets.initialize(),
            window.acceptance.assets.initialize(),
          ]);
        }, mode);
        if (['paused-retry', 'metadata-abort', 'rollback-during-partial-migration'].includes(mode)) {
          const before = await rawAssets(page);
          expect(before.some((row) => row.legacy)).toBe(true);
          expect(
            await page.evaluate(() =>
              localStorage.getItem('drawnix_asset_migration_v5')
            )
          ).toBeNull();
          if (mode === 'rollback-during-partial-migration') {
            // Downgrade while one old-format row still needs migration.
            await load('previous');
            const recovered = await page.evaluate(async () => {
              await window.acceptance.assets.initialize();
              return (await window.acceptance.assets.getAllAssets()).map((row) => row.id);
            });
            expect(recovered.sort()).toEqual(
              originals.map((row) => row.id).sort()
            );
            await load('current');
          }
          await page.evaluate(async () => {
            window.acceptance.cache.resumeCacheWrites();
            await window.acceptance.assets.initialize();
          });
        }
        const stored = await rawAssets(page);
        expect(stored).toHaveLength(originals.length);
        expect(stored.every((row) => !row.legacy)).toBe(true);
        expect(new Set(stored.map((row) => row.url)).size).toBe(originals.length);
        expect(
          await page.evaluate(() =>
            localStorage.getItem('drawnix_asset_migration_v5')
          )
        ).toBe('done');
        const versions = largeLibrary
          ? ['current', 'current', 'previous', 'current', 'current']
          : ['current', 'current', 'previous'];
        for (const version of versions) {
          await load(version);
          const data = await page.evaluate(async (version) => {
            const a = window.acceptance;
            await a.assets.initialize();
            const assets = await a.assets.getAllAssets();
            return Promise.all(
              assets.map(async (row) => {
                const blob = await a.cache.getCachedBlob(row.url, {
                  allowNetwork: false,
                });
                let bytes;
                try {
                  bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
                } catch (error) {
                  throw new Error(
                    `${version}: ${row.id}, Blob size ${blob?.size}: ${String(
                      error
                    )}`
                  );
                }
                return {
                  id: row.id,
                  name: row.name,
                  character: row.characterMeta?.name,
                  size: row.size,
                  bytes,
                  blobSize: blob?.size,
                };
              })
            );
          }, version);
          expect(data).toHaveLength(originals.length);
          for (const row of data) {
            const original = originals.find((original) => original.id === row.id);
            expect(original).toBeDefined();
            expect(row.name).toBe(original.name);
            expect(row.character).toBe(original.character);
            expect(row.blobSize).toBe(row.size);
            expect(row.bytes).toEqual(original.bytes);
          }
        }
        return { assetCount: originals.length, verifiedVersions: versions };
      },
      [/\[AssetStorageService\] Failed to process asset old-/]
    );
  }
  await scenario(
    'pricing-cache-real-persistence-reload-rollback',
    async ({ page, load, origin }) => {
      await page.evaluate(() => {
        const video = {
          inputCnyMtok: null,
          outputCnyMtok: null,
          flatCny: null,
          billingType: 'tiered',
          tieredCny: [{ label: '720p', perSecondCny: 0.3 }],
        };
        localStorage.setItem(
          'drawnix_settings',
          JSON.stringify({
            providerProfiles: [
              {
                id: 'fixture',
                name: '保留供应商',
                providerType: 'openai',
                baseUrl: 'https://fixture.example.test/v1',
                apiKey: '',
                authType: 'bearer',
                enabled: true,
                capabilities: {
                  text: true,
                  image: true,
                  video: true,
                  audio: false,
                },
              },
            ],
            providerCatalogs: [
              {
                profileId: 'fixture',
                discoveredAt: 1700000000000,
                discoveredModels: [
                  { id: 'gpt-image-2.6-flare', label: 'Flare', type: 'image' },
                ],
                selectedModelIds: ['gpt-image-2.6-flare'],
                sourceBaseUrl: 'https://fixture.example.test/v1',
              },
            ],
            providerPricingCache: [
              {
                profileId: 'fixture',
                fetchedAt: Date.now(),
                groups: [],
                sourceSignature: 'preserved',
                modelEndpoints: {
                  image: { generate: { path: '/images/generations' } },
                },
                prices: {
                  video,
                  image: {
                    ...video,
                    tieredCny: [{ label: '4K', perRequestCny: 0.21 }],
                  },
                },
              },
            ],
            language: 'zh-CN',
          })
        );
      });
      await load('current');
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              JSON.parse(localStorage.getItem('drawnix_settings'))
                .providerPricingCache[0].prices.image
          )
        )
        .toBeUndefined();
      expect(
        await page.evaluate(
          () =>
            window.acceptance.pricing.getModelPrice('fixture', 'image')
              .tieredCny[0].perRequestCny
        )
      ).toBe(0.21);
      for (const version of ['current', 'previous']) {
        await load(version);
        const read = await page.evaluate(() => {
          const a = window.acceptance;
          const c = a.pricing.getCache('fixture');
          return {
            image: a.pricing.getModelPrice('fixture', 'image'),
            video: a.formatModelPrice(c.prices.video),
            source: c.sourceSignature,
            endpoint: c.modelEndpoints.image.generate.path,
            providerName: a.settings
              .getSetting('providerProfiles')
              .find((p) => p.id === 'fixture')?.name,
            selectedModels: a.settings
              .getSetting('providerCatalogs')
              .find((catalog) => catalog.profileId === 'fixture')
              ?.selectedModelIds,
          };
        });
        expect(read.image).toBeNull();
        expect(read.video).toContain('0.3');
        expect(read.source).toBe('preserved');
        expect(read.endpoint).toBe('/images/generations');
        expect(read.providerName).toBe('保留供应商');
        expect(read.selectedModels).toEqual(['gpt-image-2.6-flare']);
      }
      await load('current');
      await page.evaluate(async (origin) => {
        await window.acceptance.pricing.fetchAndCache(
          'fixture',
          `${origin}/fixture/pricing`,
          '',
          'default',
          0.7,
          { promoteToAutoRefresh: true }
        );
      }, origin);
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              JSON.parse(localStorage.getItem('drawnix_settings'))
                .providerPricingCache[0].autoRefreshSourceSignature
          )
        )
        .toBeTruthy();
      expect(
        await page.evaluate(
          () =>
            window.acceptance.pricing.getModelPrice(
              'fixture',
              'gpt-image-2.6-flare'
            ).tieredCny[0].perRequestCny
        )
      ).toBe(0.21);
      await load('current');
      expect(
        await page.evaluate(() =>
          window.acceptance.pricing.getModelPrice(
            'fixture',
            'gpt-image-2.6-flare'
          )
        )
      ).toBeNull();
      await page.evaluate(
        (origin) =>
          window.acceptance.pricing.warmupProfiles([
            {
              id: 'fixture',
              name: 'Local fixture',
              enabled: true,
              baseUrl: origin + '/v1',
              apiKey: '',
              pricingUrl: origin + '/fixture/pricing',
              pricingGroup: 'default',
              cnyPerUsd: 0.7,
            },
          ]),
        origin
      );
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              window.acceptance.pricing.getModelPrice(
                'fixture',
                'gpt-image-2.6-flare'
              )?.tieredCny?.[0].perRequestCny
          )
        )
        .toBe(0.21);
      expect(pricingRequests).toBe(2);
      await load('previous');
      expect(
        await page.evaluate(() =>
          window.acceptance.pricing.getModelPrice(
            'fixture',
            'gpt-image-2.6-flare'
          )
        )
      ).toBeNull();
    }
  );
  if (process.env.ACCEPTANCE_LIVE_PRICING === '1') {
    await scenario('live-public-pricing-read-only', async ({ page, load }) => {
      await load('current');
      const result = await page.evaluate(async () => {
        const cache = await window.acceptance.pricing.fetchAndCache(
          'live-public',
          'https://api.tu-zi.com/api/pricing',
          '',
          'default',
          0.7
        );
        return {
          models: Object.keys(cache.prices).length,
          groups: cache.groups.length,
        };
      });
      expect(result.models).toBeGreaterThan(0);
      expect(result.groups).toBeGreaterThan(0);
    });
  }
})()
  .catch((error) => {
    results.push({ name: 'runner', passed: false, error: String(error) });
  })
  .finally(async () => {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
    fs.writeFileSync(
      output,
      JSON.stringify({ browser: browserName, results }, null, 2) + '\n'
    );
    process.exitCode = results.every((result) => result.passed) ? 0 : 1;
  });
