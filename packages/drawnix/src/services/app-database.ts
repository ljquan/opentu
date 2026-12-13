import {
  APP_DB_STORES,
  getAppDB,
  LEGACY_MIGRATION_PREFIX as PREFIX,
} from './app-db-connection';
export {
  APP_DB_NAME,
  APP_DB_STORES,
  closeAppDB,
  getAppDB,
} from './app-db-connection';

const { TASKS, WORKFLOWS, CONFIG } = APP_DB_STORES;
export type HistoryStore = typeof TASKS | typeof WORKFLOWS;
type Store = HistoryStore | typeof CONFIG;
const PAGE_SIZE = 32;
type Migration = {
  key: string;
  state: 'new' | 'copy' | 'manual' | 'done';
  revision: number;
};
export type HistoryPreview = {
  store: HistoryStore;
  ids: string[];
  revision: number;
};

export function isMigrationKey(key: unknown): boolean {
  return typeof key === 'string' && key.startsWith(PREFIX);
}

function deletionKey(store: Store, id: string): string {
  return PREFIX + store + ':' + id;
}

function deletionRange(store: Store): IDBKeyRange {
  const base = PREFIX + store;
  return IDBKeyRange.bound(base + ':', base + ';', false, true);
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error('数据库事务已中止'));
  });
}

function openLegacy(): Promise<IDBDatabase | undefined> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('sw-task-queue');
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(new Error('读取旧任务数据库超时'));
    }, 3000);
    request.onupgradeneeded = () => {
      clearTimeout(timer);
      request.transaction?.abort(); // Never create a legacy database on a new installation.
      resolve(undefined);
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(request.error);
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      const db = request.result;
      if (expired) db.close();
      else {
        db.onversionchange = () => db.close();
        resolve(db);
      }
    };
  });
}

// Serialize the first decision with writers, deletions and other tabs.
async function decide(db: IDBDatabase, store: Store): Promise<Migration> {
  const tx = db.transaction([CONFIG, store], 'readwrite');
  const meta = tx.objectStore(CONFIG);
  const key = PREFIX + store;
  let decision: Migration | undefined;
  const read = meta.get(key);
  read.onsuccess = () => {
    const previous: Migration | undefined = read.result;
    if (previous && previous.state !== 'new') {
      decision = previous;
      return;
    }
    if (store === CONFIG || !previous) {
      decision = { key, state: store === CONFIG ? 'copy' : 'manual', revision: 0 };
      meta.put(decision);
      return;
    }
    const count = tx.objectStore(store).count();
    count.onsuccess = () => {
      decision = { ...previous, state: count.result ? 'manual' : 'copy' };
      meta.put(decision);
    };
  };
  await committed(tx);
  if (!decision) throw new Error('未能读取历史迁移状态');
  return decision;
}

// A deletion before/during the first copy must prevent any pending batch from
// replaying it. Clearing history (including replace-restore) is definitive.
export async function removeHistory(
  db: IDBDatabase,
  store: HistoryStore,
  id?: string
): Promise<void> {
  const tx = db.transaction([store, CONFIG], 'readwrite');
  const data = tx.objectStore(store);
  const meta = tx.objectStore(CONFIG);
  if (id === undefined) data.clear();
  else data.delete(id);
  const key = PREFIX + store;
  const read = meta.get(key);
  read.onsuccess = () => {
    const previous: Migration | undefined = read.result;
    if (previous?.state === 'done') return;
    if (id === undefined) meta.delete(deletionRange(store));
    else {
      const deleted = deletionKey(store, id);
      meta.put({ key: deleted });
    }
    meta.put({
      key,
      state: id === undefined ? 'done' : 'manual',
      revision: (previous?.revision ?? 0) + 1,
    });
  };
  await committed(tx);
}

/** Replace restore must not import another browser's migration decisions. */
export async function clearConfigForRestore(
  includeSecrets: boolean
): Promise<void> {
  const db = await getAppDB();
  const tx = db.transaction(CONFIG, 'readwrite');
  const config = tx.objectStore(CONFIG);
  if (includeSecrets) {
    const cursor = config.openKeyCursor();
    cursor.onsuccess = () => {
      const item = cursor.result;
      if (!item) return;
      if (!isMigrationKey(item.key)) config.delete(item.key);
      item.continue();
    };
  } else {
    config.delete('systemPrompt');
  }
  config.put({ key: PREFIX + CONFIG, state: 'done', revision: 0 });
  await committed(tx);
}

async function keys(db: IDBDatabase, store: Store): Promise<string[]> {
  const ids = await result(
    db.transaction(store).objectStore(store).getAllKeys()
  );
  return ids.filter(
    (id): id is string =>
      typeof id === 'string' &&
      !!id &&
      (store !== CONFIG || !isMigrationKey(id))
  );
}

// Never keep a destination transaction open while reading a different database.
// Recheck the marker and every key inside each write transaction. Concurrent
// copies and retries can only insert missing keys, never overwrite live data.
async function copyMissing(
  old: IDBDatabase,
  db: IDBDatabase,
  store: Store,
  ids: string[],
  decision: Migration
): Promise<number> {
  let added = 0;
  for (let start = 0; start < ids.length || start === 0; start += PAGE_SIZE) {
    const page = ids.slice(start, start + PAGE_SIZE);
    const source = old.transaction(store).objectStore(store);
    const records = await Promise.all(page.map((id) => result(source.get(id))));
    const tx = db.transaction([store, CONFIG], 'readwrite');
    const meta = tx.objectStore(CONFIG);
    const target = tx.objectStore(store);
    const check = meta.get(decision.key);
    let stale = false;
    let inserted = 0;
    check.onsuccess = () => {
      const current: Migration | undefined = check.result;
      if (
        current?.state !== decision.state ||
        current.revision !== decision.revision
      ) {
        stale = true;
        return;
      }
      records.forEach((record, index) => {
        const id = page[index];
        if (!record || record[store === CONFIG ? 'key' : 'id'] !== id) return;
        const insert = () => {
          const exists = target.getKey(id);
          exists.onsuccess = () => {
            if (exists.result === undefined) {
              target.add(record);
              inserted++;
            }
          };
        };
        if (store !== CONFIG) {
          const deleted = meta.getKey(deletionKey(store, id));
          deleted.onsuccess = () => {
            if (deleted.result === undefined) insert();
          };
        } else insert();
      });
      // Queue cleanup after the per-ID deletion checks in this transaction.
      if (store !== CONFIG && start + PAGE_SIZE >= ids.length)
        meta.delete(deletionRange(store));
      if (start + PAGE_SIZE >= ids.length)
        meta.put({ ...decision, state: 'done' });
    };
    await committed(tx);
    if (stale) break;
    added += inserted;
  }
  return added;
}

async function migrate(): Promise<void> {
  const db = await getAppDB();
  const old = await openLegacy();
  if (!old) return;
  try {
    for (const store of Object.values(APP_DB_STORES)) {
      if (!old.objectStoreNames.contains(store)) continue;
      try {
        const decision = await decide(db, store);
        if (decision.state === 'copy') {
          await copyMissing(old, db, store, await keys(old, store), decision);
        }
      } catch (error) {
        console.warn('[AppDB] 旧数据迁移未完成，可重试', store, error);
      }
    }
  } finally {
    old.close();
  }
}

let migration: Promise<void> | undefined;

export function migrateFromLegacyDB(): Promise<void> {
  if (!migration) {
    migration = migrate()
      .catch((error) => {
        // Existing main-thread records must still load if the legacy DB is unavailable.
        console.warn('[AppDB] 暂时无法迁移旧数据', error);
      })
      .finally(() => {
        migration = undefined;
      });
  }
  return migration;
}

export async function previewLegacyHistory(): Promise<HistoryPreview[]> {
  await migrateFromLegacyDB();
  const db = await getAppDB();
  const old = await openLegacy();
  if (!old) return [];
  try {
    const previews: HistoryPreview[] = [];
    for (const store of [TASKS, WORKFLOWS] as const) {
      if (!old.objectStoreNames.contains(store)) continue;
      const decision = await decide(db, store);
      if (decision.state === 'copy')
        throw new Error('旧历史迁移尚未完成，请重新检查。');
      if (decision.state !== 'manual') continue;
      const existing = new Set(await keys(db, store));
      const deleted = new Set(await result(
        db.transaction(CONFIG).objectStore(CONFIG).getAllKeys(deletionRange(store))
      ));
      const ids = (await keys(old, store)).filter(
        (id) => !existing.has(id) && !deleted.has(deletionKey(store, id))
      );
      if (ids.length)
        previews.push({ store, ids, revision: decision.revision });
    }
    return previews;
  } finally {
    old.close();
  }
}

export async function restoreLegacyHistory(
  preview: HistoryPreview
): Promise<number> {
  const db = await getAppDB();
  const old = await openLegacy();
  if (!old) return 0;
  try {
    if (!old.objectStoreNames.contains(preview.store)) return 0;
    return await copyMissing(old, db, preview.store, preview.ids, {
      key: PREFIX + preview.store,
      state: 'manual',
      revision: preview.revision,
    });
  } finally {
    old.close();
  }
}
