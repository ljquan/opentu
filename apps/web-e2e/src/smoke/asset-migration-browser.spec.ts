import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test as base, expect } from '../fixtures/test-base';

const test = base.extend({
  context: async (
    {
      context,
      browserName,
      playwright,
      baseURL,
      contextOptions,
      ignoreHTTPSErrors,
      serviceWorkers,
      viewport,
      userAgent,
      deviceScaleFactor,
      isMobile,
      hasTouch,
    },
    use
  ) => {
    if (browserName !== 'webkit') {
      await use(context);
      return;
    }
    // WebKit's ephemeral context rejects native IDB Blob writes before the
    // application runs. A disposable persistent profile can hold legacy data.
    const profile = await mkdtemp(join(tmpdir(), 'opentu-asset-ui-webkit-'));
    try {
      const persistent = await playwright.webkit.launchPersistentContext(
        profile,
        {
          ...contextOptions,
          baseURL,
          ignoreHTTPSErrors,
          serviceWorkers,
          viewport,
          userAgent,
          deviceScaleFactor,
          isMobile,
          hasTouch,
        }
      );
      try {
        // The Playwright runner records failure traces for this context too.
        await use(persistent);
      } finally {
        await persistent.close();
      }
    } finally {
      await rm(profile, { recursive: true, force: true });
    }
  },
});

test('@production 旧素材在真实 IndexedDB 和 Cache Storage 迁移、刷新后仍可读', async ({
  page,
}) => {
  await page.goto('/sw-debug.html');
  // Expected bytes live in Node, independent of either browser storage backend.
  const originals = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('aitu-assets');
      request.onupgradeneeded = () =>
        request.result.createObjectStore('assets');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const rows = [];
      for (let i = 0; i < 12; i++) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = i === 0 ? 2048 : 256;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = `hsl(${i * 29},70%,50%)`;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#000';
        ctx.fillText(`Historical asset ${i}`, 20, 40);
        const blob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(
            (value) =>
              value
                ? resolve(value)
                : reject(new Error('Canvas fixture encoding failed')),
            'image/png'
          )
        );
        rows.push({
          id: `legacy-${i}`,
          type: 'IMAGE',
          source: i % 2 ? 'AI_GENERATED' : 'LOCAL',
          name: `历史素材${i}`,
          mimeType: 'image/png',
          createdAt: 1700000000000 + i,
          size: blob.size,
          blobData: blob,
          category: 'CHARACTER',
          characterMeta: { name: `角色${i}`, prompt: `说明${i}` },
          prompt: `提示${i}`,
          modelName: 'fixture-model',
        });
      }
      const tx = db.transaction('assets', 'readwrite');
      await new Promise<void>((resolve, reject) => {
        let requestError: DOMException | null = null;
        const failed = () =>
          reject(
            new Error(
              `Legacy asset seed failed: ${
                requestError || tx.error || 'transaction aborted'
              }`
            )
          );
        tx.oncomplete = () => resolve();
        tx.onerror = failed;
        tx.onabort = failed;
        for (const row of rows) {
          const request = tx.objectStore('assets').put(row, row.id);
          request.onerror = () => {
            requestError ||= request.error;
          };
        }
      });
      localStorage.setItem('drawnix_asset_migration_v4', 'done');
      localStorage.setItem('opentu-canvas-resources-2026-10-seen', 'true');
      localStorage.setItem(
        'opentu:announcement-dismissed:muse-video-2-0',
        'true'
      );
      return Promise.all(
        rows.map(async ({ blobData, ...metadata }) => ({
          metadata,
          bytes: Array.from(new Uint8Array(await blobData.arrayBuffer())),
        }))
      );
    } finally {
      db.close();
    }
  });
  const visits = process.env['DIRECTOR_ROLLBACK_DIST']
    ? ['/', '/', '/_acceptance/baseline', '/_acceptance/current']
    : ['/', '/'];
  for (const visit of visits) {
    await page.goto(visit);
    await page.getByTestId('ai-input-textarea').waitFor();
    await page
      .getByRole('radio', { name: '素材库', exact: true })
      .locator('..')
      .click();
    await expect(page.getByTestId('media-library-grid')).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => localStorage.getItem('drawnix_asset_migration_v5'))
      )
      .toBe('done');
    const result = await page.evaluate(async () => {
      const openExisting = (name: string) =>
        new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open(name);
          request.onupgradeneeded = () => {
            request.transaction?.abort();
            reject(new Error(`Expected migrated database missing: ${name}`));
          };
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      const db = await openExisting('aitu-assets');
      const rows = await new Promise<any[]>((resolve, reject) => {
        const request = db.transaction('assets').objectStore('assets').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      let migrated: Cache | undefined;
      let cacheError: string | undefined;
      try {
        migrated = await caches.open('drawnix-images');
      } catch (error) {
        cacheError = String(error);
      }
      let fallback: IDBDatabase | undefined;
      const checks = [];
      try {
        for (const row of rows) {
          let bytes: ArrayBuffer | undefined;
          let storage = 'Cache Storage';
          try {
            const response = await migrated?.match(row.url);
            if (response) bytes = await response.arrayBuffer();
          } catch (error) {
            cacheError = String(error);
          }
          // The product reads Cache Storage first, then its durable IDB fallback.
          // A successful Cache.put alone does not guarantee WebKit can read it.
          if (!bytes) {
            storage = 'IndexedDB';
            fallback ||= await openExisting('drawnix-unified-cache');
            const blob = await new Promise<Blob | undefined>(
              (resolve, reject) => {
                const request = fallback!
                  .transaction('media-blobs')
                  .objectStore('media-blobs')
                  .get(row.url);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
              }
            );
            if (!blob)
              throw new Error(
                `Migrated bytes missing from both stores: ${row.id}`
              );
            bytes = await blob.arrayBuffer();
          }
          const { blobData: _legacy, ...metadata } = row;
          checks.push({
            metadata,
            bytes: Array.from(new Uint8Array(bytes)),
            legacyBlob: 'blobData' in row,
            storage,
            cacheError,
          });
        }
      } finally {
        fallback?.close();
      }
      return checks;
    });
    expect(result).toHaveLength(12);
    expect(result.map((row) => row.metadata.id).sort()).toEqual(
      originals.map((row) => row.metadata.id).sort()
    );
    for (const row of result) {
      const original = originals.find(
        (item) => item.metadata.id === row.metadata.id
      )!;
      expect(row.metadata).toMatchObject(original.metadata);
      expect(row.legacyBlob).toBe(false);
      expect(row.bytes).toEqual(original.bytes);
      expect(row.metadata.size).toBe(row.bytes.length);
    }
    await expect
      .poll(() =>
        page
          .getByTestId('media-library-grid')
          .locator('img')
          .evaluateAll(
            (images) =>
              images.filter(
                (image) =>
                  image instanceof HTMLImageElement &&
                  image.complete &&
                  image.naturalWidth > 0
              ).length
          )
      )
      .toBeGreaterThan(0);
  }
});
