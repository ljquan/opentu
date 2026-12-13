import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APP_DB_NAME,
  clearConfigForRestore,
  closeAppDB,
  getAppDB,
  migrateFromLegacyDB,
  previewLegacyHistory,
  restoreLegacyHistory,
} from './app-database';
import { taskStorageWriter } from './media-executor/task-storage-writer';
import { workflowStorageWriter } from './workflow-engine/workflow-storage-writer';
import {
  readStoreRecords,
  writeStoreRecords,
} from './backup-restore/idb-store-backup';

const LEGACY = 'sw-task-queue';
const task = (id: string) => ({
  id,
  type: 'image' as const,
  params: { prompt: id },
  status: 'failed' as const,
  createdAt: 1,
  updatedAt: 1,
});
const workflow = (id: string) => ({
  id,
  name: id,
  steps: [],
  status: 'completed' as const,
  createdAt: 1,
  updatedAt: 1,
});

function request<T>(req: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function seed(
  name: string,
  stores: Record<string, object[]>,
  version = 1
) {
  const open = indexedDB.open(name, version);
  open.onupgradeneeded = () => {
    for (const [key, records] of Object.entries(stores)) {
      const store = open.result.createObjectStore(key, {
        keyPath: key === 'config' ? 'key' : 'id',
      });
      if (key === 'tasks') store.createIndex('createdAt', 'createdAt');
      for (const record of records) store.put(record);
    }
  };
  (await request(open)).close();
}

async function records(store: string) {
  const db = await getAppDB();
  return request(db.transaction(store).objectStore(store).getAll());
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  taskStorageWriter.resumeWrites();
  workflowStorageWriter.resumeWrites();
});
afterEach(() => {
  closeAppDB();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('aitu-app schema and connection lifetime', () => {
  it('creates all stores and indexes even if a task is the first write', async () => {
    await taskStorageWriter.saveTask(task('first'));
    const db = await getAppDB();
    expect(Array.from(db.objectStoreNames)).toEqual([
      'config',
      'tasks',
      'workflows',
    ]);
    expect(db.version).toBe(1);
    expect(
      Array.from(db.transaction('tasks').objectStore('tasks').indexNames)
    ).toEqual(['createdAt', 'status', 'type', 'updatedAt']);
    closeAppDB();
    expect((await getAppDB()).version).toBe(1);
    await workflowStorageWriter.saveWorkflow(workflow('w'));
    expect(await workflowStorageWriter.getWorkflow('w')).toEqual(workflow('w'));
  });

  it.each([1, 4])(
    'repairs a partial v%s with its original records and no further bump',
    async (version) => {
      await seed(
        APP_DB_NAME,
        { tasks: [task('kept')], other: [{ id: 'extra' }] },
        version
      );
      const [a, b] = await Promise.all([getAppDB(), getAppDB()]);
      expect(a).toBe(b);
      expect(a.version).toBe(version + 1);
      expect(await records('other')).toEqual([{ id: 'extra' }]);
      expect(await records('tasks')).toEqual([task('kept')]);
      expect(
        await request(
          a.transaction('tasks').objectStore('tasks').index('updatedAt').get(1)
        )
      ).toEqual(task('kept'));
      expect(await records('workflows')).toEqual([]);
      expect(await readStoreRecords(APP_DB_NAME, 'config')).toEqual([]);
      closeAppDB();
      expect((await getAppDB()).version).toBe(version + 1);
    }
  );

  it('yields to another tab and reconnects on the installed version', async () => {
    await getAppDB();
    (await request(indexedDB.open(APP_DB_NAME, 3))).close();
    await taskStorageWriter.saveTask(task('retry'));
    expect((await getAppDB()).version).toBe(3);
    expect(await records('tasks')).toEqual([task('retry')]);
  });

  it('a failed open does not poison the connection promise', async () => {
    vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
      throw new Error('busy');
    });
    await expect(getAppDB()).rejects.toThrow('busy');
    expect((await getAppDB()).version).toBe(1);
  });
});

describe('legacy history migration', () => {
  it('does not create the old database when absent', async () => {
    await migrateFromLegacyDB();
    expect((await indexedDB.databases()).map((item) => item.name)).toEqual([
      APP_DB_NAME,
    ]);
  });
  it('waits for one migration, copies newly created stores and never replays deleted data', async () => {
    await seed(LEGACY, { tasks: [task('a')], workflows: [workflow('b')] });
    const first = migrateFromLegacyDB();
    expect(migrateFromLegacyDB()).toBe(first);
    await first;
    expect(await records('tasks')).toEqual([task('a')]);
    expect(await records('workflows')).toEqual([workflow('b')]);
    await taskStorageWriter.deleteTask('a');
    await workflowStorageWriter.deleteWorkflow('b');
    closeAppDB();
    await migrateFromLegacyDB();
    expect(await records('tasks')).toEqual([]);
    expect(await records('workflows')).toEqual([]);
    expect(await previewLegacyHistory()).toEqual([]);
    expect(await readStoreRecords(LEGACY, 'tasks')).toHaveLength(1);
  });
  it('requires confirmation for an existing empty table, even after index repair', async () => {
    await seed(APP_DB_NAME, { tasks: [] });
    await seed(LEGACY, { tasks: [task('old')], workflows: [workflow('old')] });
    await migrateFromLegacyDB();
    expect(await records('tasks')).toEqual([]);
    expect(await records('workflows')).toEqual([workflow('old')]);
    const [plan] = await previewLegacyHistory();
    expect(plan).toMatchObject({ store: 'tasks', ids: ['old'] });
    expect(await restoreLegacyHistory(plan)).toBe(1);
  });
  it.each(['tasks', 'workflows'] as const)(
    'excludes a known deleted %s ID from new previews and from writes',
    async (store) => {
      const make = store === 'tasks' ? task : workflow;
      await seed(APP_DB_NAME, { [store]: [make('a')] });
      await seed(LEGACY, { [store]: [make('a'), make('b')] });
      const [stale] = await previewLegacyHistory();
      if (store === 'tasks') await taskStorageWriter.deleteTask('a');
      else await workflowStorageWriter.deleteWorkflow('a');
      expect(await restoreLegacyHistory(stale)).toBe(0);
      expect(await readStoreRecords(APP_DB_NAME, 'config')).toEqual([]);
      closeAppDB();
      const [plan] = await previewLegacyHistory();
      expect(plan.ids).toEqual(['b']);
      expect(await restoreLegacyHistory({ ...plan, ids: ['a', 'b'] })).toBe(1);
      expect(await records(store)).toEqual([make('b')]);
    }
  );
  it('defers populated history independently and preserves newer records across inspection and restore', async () => {
    await seed(LEGACY, {
      tasks: [task('same'), task('old'), task('race')],
      workflows: [workflow('old')],
      config: [{ key: 'a', value: 'old' }, { key: 'b' }],
    });
    await taskStorageWriter.saveTask({ ...task('same'), updatedAt: 2 });
    await writeStoreRecords(APP_DB_NAME, 'config', [
      { key: 'a', value: { key: 'a', value: 'new' } },
    ]);
    await migrateFromLegacyDB();
    expect(await records('tasks')).toEqual([{ ...task('same'), updatedAt: 2 }]);
    expect(await records('workflows')).toEqual([workflow('old')]);
    expect(
      (await readStoreRecords(APP_DB_NAME, 'config')).map((r) => r.value)
    ).toEqual([{ key: 'a', value: 'new' }, { key: 'b' }]);
    const previews = await previewLegacyHistory();
    expect(previews).toMatchObject([{ store: 'tasks', ids: ['old', 'race'] }]);
    await taskStorageWriter.saveTask({ ...task('race'), updatedAt: 5 });
    expect(await restoreLegacyHistory(previews[0])).toBe(1);
    expect(await restoreLegacyHistory(previews[0])).toBe(0);
    expect((await taskStorageWriter.getTask('race'))?.updatedAt).toBe(5);
    expect(await records('tasks')).toHaveLength(3);
  });
  it('keeps a populated workflow store manual when task storage is empty', async () => {
    await seed(LEGACY, { tasks: [task('a')], workflows: [workflow('w')] });
    await workflowStorageWriter.saveWorkflow(workflow('current'));
    const [plan] = await previewLegacyHistory();
    expect(plan).toMatchObject({ store: 'workflows', ids: ['w'] });
    expect(await records('tasks')).toHaveLength(1);
    expect(await records('workflows')).toHaveLength(1);
    expect(await restoreLegacyHistory(plan)).toBe(1);
    expect(await records('workflows')).toHaveLength(2);
  });
  it('invalidates stale previews on deletion, before startup and during replace restore', async () => {
    await seed(LEGACY, { tasks: [task('old')], workflows: [workflow('old')] });
    await taskStorageWriter.saveTask(task('a'));
    await taskStorageWriter.deleteTask('a');
    const [plan] = await previewLegacyHistory();
    expect(await records('tasks')).toEqual([]);
    await taskStorageWriter.clearAllTasks();
    await workflowStorageWriter.clearAllWorkflows();
    expect(await restoreLegacyHistory(plan)).toBe(0);
    await clearConfigForRestore(true);
    closeAppDB();
    await migrateFromLegacyDB();
    expect(await records('tasks')).toEqual([]);
    expect(await records('workflows')).toEqual([]);
  });
  it('can retry an aborted copy without marking it complete or blocking other stores', async () => {
    await seed(LEGACY, { tasks: [task('retry')], workflows: [workflow('ok')] });
    const add = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown
    ) {
      const req = add.call(this, value);
      if (this.name === 'tasks') this.transaction.abort();
      return req;
    });
    await migrateFromLegacyDB();
    expect(await records('tasks')).toEqual([]);
    expect(await records('workflows')).toHaveLength(1);
    vi.restoreAllMocks();
    await migrateFromLegacyDB();
    expect(await records('tasks')).toEqual([task('retry')]);
  });
  it('exports over 200 records and isolates migration metadata from backups', async () => {
    const many = Array.from({ length: 205 }, (_, i) => task(String(i)));
    await seed(LEGACY, {
      tasks: many,
      config: [{ key: 'systemPrompt' }, { key: 'other' }],
    });
    await migrateFromLegacyDB();
    expect(await readStoreRecords(APP_DB_NAME, 'tasks')).toHaveLength(
      many.length
    );
    const markers = (await records('config')).filter((v) => v.state === 'done');
    expect(markers.length).toBeGreaterThan(0);
    expect(await readStoreRecords(APP_DB_NAME, 'config')).toHaveLength(2);
    expect(
      await writeStoreRecords(APP_DB_NAME, 'config', [
        { key: 'other', value: { ...markers[0], state: 'manual' } },
      ])
    ).toBe(0);
    await clearConfigForRestore(false);
    expect(await readStoreRecords(APP_DB_NAME, 'config')).toEqual([
      { key: 'other', value: { key: 'other' } },
    ]);
    await clearConfigForRestore(true);
    expect(await readStoreRecords(APP_DB_NAME, 'config')).toEqual([]);
    expect(
      (await records('config')).filter((v) => v.state === 'done')
    ).toHaveLength(markers.length);
  });
});

describe('upgrade and migration races', () => {
  it('times out behind an old tab, aborts the stale upgrade and permits retry', async () => {
    await seed(APP_DB_NAME, { tasks: [task('kept')] });
    const blocker = await request(indexedDB.open(APP_DB_NAME, 1));
    try {
      await expect(getAppDB()).rejects.toThrow('请关闭其他开图页面后重试');
    } finally {
      blocker.close();
    }
    const reopened = await request(indexedDB.open(APP_DB_NAME));
    expect(reopened.version).toBe(1);
    reopened.close();
    expect((await getAppDB()).version).toBe(2);
    expect(await records('tasks')).toEqual([task('kept')]);
  }, 15000);

  it('does not replay a deleted ID when a later batch restarts after an abort', async () => {
    const tasks = Array.from({ length: 45 }, (_, index) =>
      task(String(index).padStart(2, '0'))
    );
    await seed(LEGACY, { tasks });
    const add = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown
    ) {
      const req = add.call(this, value);
      if (this.name === 'tasks' && (value as { id: string }).id === '40')
        this.transaction.abort();
      return req;
    });
    await migrateFromLegacyDB();
    vi.restoreAllMocks();
    const saved = await records('tasks');
    expect(saved.length).toBeGreaterThan(0);
    expect(saved.length).toBeLessThan(tasks.length);
    await taskStorageWriter.deleteTask('00');
    closeAppDB();
    await migrateFromLegacyDB();
    expect(await taskStorageWriter.getTask('00')).toBeNull();
    expect(await records('tasks')).toHaveLength(saved.length - 1);
  });

  it('keeps a complete v1 readable by clients that require exactly v1', async () => {
    await getAppDB();
    await taskStorageWriter.saveTask(task('existing'));
    closeAppDB();
    const oldClient = await request(indexedDB.open(APP_DB_NAME, 1));
    expect(
      await request(
        oldClient.transaction('tasks').objectStore('tasks').get('existing')
      )
    ).toEqual(task('existing'));
    oldClient.close();
  });
});
