import { test, expect } from '../fixtures/test-base';

test('@production 旧素材在真实 IndexedDB 和 Cache Storage 迁移、刷新后仍可读', async ({
  page,
}) => {
  await page.goto('/sw-debug.html');
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('aitu-assets');
      request.onupgradeneeded = () =>
        request.result.createObjectStore('assets');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const rows = [];
    for (let i = 0; i < 12; i++) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = i === 0 ? 2048 : 256;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = `hsl(${i * 29},70%,50%)`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#000';
      ctx.fillText(`Historical asset ${i}`, 20, 40);
      const blob = await new Promise<Blob>((resolve) =>
        canvas.toBlob((b) => resolve(b!), 'image/png')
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
    const backup = await caches.open('acceptance-original-blobs');
    for (const row of rows)
      await backup.put(`/original/${row.id}`, new Response(row.blobData));
    const tx = db.transaction('assets', 'readwrite');
    for (const row of rows) tx.objectStore('assets').put(row, row.id);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    localStorage.setItem('drawnix_asset_migration_v4', 'done');
    localStorage.setItem('opentu-canvas-resources-2026-10-seen', 'true');
    localStorage.setItem(
      'opentu:announcement-dismissed:muse-video-2-0',
      'true'
    );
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
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('aitu-assets');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const rows = await new Promise<any[]>((resolve, reject) => {
        const request = db.transaction('assets').objectStore('assets').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      const migrated = await caches.open('drawnix-images');
      const originals = await caches.open('acceptance-original-blobs');
      const checks = [];
      for (const row of rows) {
        const actual = await migrated.match(row.url);
        const original = await originals.match(`/original/${row.id}`);
        const a = new Uint8Array(await actual!.arrayBuffer());
        const b = new Uint8Array(await original!.arrayBuffer());
        checks.push({
          id: row.id,
          bytesEqual:
            a.length === b.length && a.every((value, i) => value === b[i]),
          legacyBlob: 'blobData' in row,
          character: row.characterMeta.name,
          prompt: row.prompt,
          size: row.size,
          actualSize: a.length,
          category: row.category,
        });
      }
      return checks;
    });
    expect(result).toHaveLength(12);
    for (const row of result) {
      const i = row.id.split('-')[1];
      expect(row).toMatchObject({
        bytesEqual: true,
        legacyBlob: false,
        character: `角色${i}`,
        prompt: `提示${i}`,
        category: 'CHARACTER',
      });
      expect(row.size).toBe(row.actualSize);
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
