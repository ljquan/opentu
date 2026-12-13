import { expect, test, type Page } from '@playwright/test';

async function seed(page: Page, target: 'missing' | 'populated' | 'empty' = 'missing') {
  // A same-origin blank page, so startup cannot open the DB before the fixture.
  await page.route('**/__history_fixture__', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<html></html>' })
  );
  await page.goto('/__history_fixture__');
  await page.evaluate(async (target) => {
    const open = async (name: string, prompt?: string) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => {
        const tasks = req.result.createObjectStore('tasks', { keyPath: 'id' });
        tasks.createIndex('createdAt', 'createdAt');
        if (prompt) tasks.add({
          id: prompt,
          type: 'image',
          status: 'failed',
          error: { message: 'offline' },
          params: { prompt },
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        if (name === 'sw-task-queue') {
          tasks.add({
            id: 'current-image-history',
            type: 'image',
            status: 'failed',
            error: { message: 'offline' },
            params: { prompt: 'current-image-history' },
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
          req.result.createObjectStore('workflows', { keyPath: 'id' }).put({
            id: 'old-workflow',
            name: 'old-workflow',
            status: 'completed',
            steps: [],
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
        }
      };
      await new Promise<void>((resolve, reject) => {
        req.onsuccess = () => {
          req.result.close();
          resolve();
        };
        req.onerror = () => reject(req.error);
      });
    };
    await open('sw-task-queue', 'legacy-image-history');
    if (target !== 'missing') {
      await open('aitu-app', target === 'populated' ? 'current-image-history' : undefined);
    }
  }, target);
}

function snapshot(page: Page) {
  return page.evaluate(async () => {
    const req = indexedDB.open('aitu-app');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      const names = Array.from(db.objectStoreNames);
      if (!names.includes('workflows')) return null;
      const tx = db.transaction(names);
      const keys = (name: string) =>
        new Promise<IDBValidKey[]>((resolve, reject) => {
          const query = tx.objectStore(name).getAllKeys();
          query.onsuccess = () => resolve(query.result);
          query.onerror = () => reject(query.error);
        });
      const indexes = Array.from(tx.objectStore('tasks').indexNames);
      const [tasks, workflows] = await Promise.all([
        keys('tasks'),
        keys('workflows'),
      ]);
      return { version: db.version, names, indexes, tasks, workflows };
    } finally {
      db.close();
    }
  });
}

test('删除最后一条迁入的任务后，刷新不重新导入', async ({ page }) => {
  await seed(page);
  await page.goto('/?sw=0');
  await page.locator('[aria-label^="任务队列"]').first().click();
  await deleteTask(page, 'legacy-image-history');
  await deleteTask(page, 'current-image-history');
  await expect.poll(async () => (await snapshot(page))?.tasks).toEqual([]);
  await page.reload();
  await page.locator('[aria-label^="任务队列"]').first().click();
  await expect(page.getByText('全部 (0)', { exact: true })).toBeVisible();
  await expect(page.getByText('legacy-image-history')).toHaveCount(0);
  expect((await snapshot(page))?.tasks).toEqual([]);
});

async function deleteTask(page: Page, prompt: string) {
  const item = page.locator('.task-item').filter({ hasText: prompt }).first();
  await item.hover();
  await item.locator('.task-item__delete-btn').click();
  await page.getByRole('button', { name: '删除', exact: true }).last().click();
  await expect(item).toHaveCount(0);
}

test('修复残缺的 v1，已有任务先确认再补入，新建工作流表独立迁移', async ({
  page,
}) => {
  await seed(page, 'populated');
  await page.goto('/?legacyData=1&sw=0');
  await page.getByRole('button', { name: '检查旧历史' }).click();
  const restore = page.getByRole('button', { name: '确认恢复 1 条任务' });
  await expect(restore).toBeVisible();
  expect(await snapshot(page)).toEqual({
    version: 2,
    names: ['config', 'tasks', 'workflows'],
    indexes: ['createdAt', 'status', 'type', 'updatedAt'],
    tasks: ['current-image-history'],
    workflows: ['old-workflow'],
  });
  await restore.click();
  await expect(page.getByText(/已恢复 1 条记录/)).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: '检查旧历史' }).click();
  await expect(page.getByText('没有需要手动恢复的记录。')).toBeVisible();
  expect((await snapshot(page))?.tasks).toEqual([
    'current-image-history',
    'legacy-image-history',
  ]);
});

test('已存在的空任务表保留为空，旧历史须手动确认', async ({ page }) => {
  await seed(page, 'empty');
  await page.goto('/?legacyData=1&sw=0');
  await page.getByRole('button', { name: '检查旧历史' }).click();
  const restore = page.getByRole('button', { name: '确认恢复 2 条任务' });
  await expect(restore).toBeVisible();
  expect((await snapshot(page))?.tasks).toEqual([]);
  await restore.click();
  await expect(page.getByText(/已恢复 2 条记录/)).toBeVisible();
  expect((await snapshot(page))?.tasks).toEqual([
    'current-image-history',
    'legacy-image-history',
  ]);
});

test('明确删除的任务在重新检查后仍不会被补入', async ({ page }) => {
  await seed(page, 'populated');
  await page.goto('/?sw=0');
  await page.locator('[aria-label^="任务队列"]').first().click();
  await deleteTask(page, 'current-image-history');
  await expect.poll(async () => (await snapshot(page))?.tasks).toEqual([]);
  await page.goto('/?legacyData=1&sw=0');
  await page.getByRole('button', { name: '检查旧历史' }).click();
  await page.getByRole('button', { name: '确认恢复 1 条任务', exact: true }).click();
  await expect(page.getByText(/已恢复 1 条记录/)).toBeVisible();
  expect((await snapshot(page))?.tasks).toEqual(['legacy-image-history']);
});

test('旧标签释放升级锁后完成修复，两个页面并行确认只恢复一次', async ({
  page,
  context,
}) => {
  await seed(page, 'populated');
  const lock = await page.evaluateHandle(async () => {
    const req = indexedDB.open('aitu-app', 1);
    return new Promise<IDBDatabase>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  });
  const first = await context.newPage();
  await first.goto('/?legacyData=1&sw=0');
  const inspect = first.getByRole('button', { name: '检查旧历史' });
  await inspect.click();
  await expect(inspect).toBeDisabled();
  await lock.evaluate((db) => db.close());
  const confirm = { name: '确认恢复 1 条任务' };
  await expect(first.getByRole('button', confirm)).toBeVisible();
  await page.goto('/?legacyData=1&sw=0');
  await page.getByRole('button', { name: '检查旧历史' }).click();
  await expect(page.getByRole('button', confirm)).toBeVisible();
  await Promise.all(
    [first, page].map((tab) => tab.getByRole('button', confirm).click())
  );
  for (const tab of [first, page]) {
    await expect(tab.getByText(/已恢复 1 条记录|历史记录已变化/)).toBeVisible();
  }
  expect((await snapshot(page))?.tasks).toEqual([
    'current-image-history',
    'legacy-image-history',
  ]);
  const fixedVersion = await page.evaluate(async () => {
    const req = indexedDB.open('aitu-app', 1);
    return new Promise<string>((resolve) => {
      req.onerror = () => resolve(req.error?.name || 'unknown');
      req.onsuccess = () => {
        req.result.close();
        resolve('opened');
      };
    });
  });
  expect(fixedVersion).toBe('VersionError');
});
