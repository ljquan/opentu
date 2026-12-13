/** One owner for the main-thread database, including upgrades from partial v1 databases. */
export const APP_DB_NAME = 'aitu-app';
export const APP_DB_STORES = {
  TASKS: 'tasks',
  WORKFLOWS: 'workflows',
  CONFIG: 'config',
} as const;
export const LEGACY_MIGRATION_PREFIX = '__opentu_legacy_sw_v1__:';

const schema = [
  {
    name: APP_DB_STORES.TASKS,
    keyPath: 'id',
    indexes: ['status', 'type', 'createdAt', 'updatedAt'],
  },
  {
    name: APP_DB_STORES.WORKFLOWS,
    keyPath: 'id',
    indexes: ['status', 'createdAt'],
  },
  { name: APP_DB_STORES.CONFIG, keyPath: 'key', indexes: [] },
];

let connection: IDBDatabase | undefined;
let opening: Promise<IDBDatabase> | undefined;

function hasSchema(db: IDBDatabase): boolean {
  if (!schema.every(({ name }) => db.objectStoreNames.contains(name)))
    return false;
  const tx = db.transaction(schema.map(({ name }) => name));
  return schema.every(({ name, indexes }) => {
    const store = tx.objectStore(name);
    return indexes.every((index) => store.indexNames.contains(index));
  });
}

function open(version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request =
      version === undefined
        ? indexedDB.open(APP_DB_NAME)
        : indexedDB.open(APP_DB_NAME, version);
    let expired = false;
    let blocked = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(
        new Error(
          blocked
            ? '数据库升级受阻，请关闭其他开图页面后重试'
            : '打开任务数据库超时'
        )
      );
    }, 5000);
    request.onblocked = () => {
      blocked = true;
    };
    request.onupgradeneeded = () => {
      const tx = request.transaction;
      if (!tx) throw new Error('数据库升级事务不可用');
      if (expired) {
        tx.abort();
        return;
      }
      // Creating indexes can take longer than the open/blocked timeout on large stores.
      clearTimeout(timer);
      const created = [];
      for (const { name, keyPath, indexes } of schema) {
        const exists = request.result.objectStoreNames.contains(name);
        const store = exists
          ? tx.objectStore(name)
          : request.result.createObjectStore(name, { keyPath });
        if (!exists && name !== APP_DB_STORES.CONFIG) created.push(name);
        for (const index of indexes) {
          if (!store.indexNames.contains(index))
            store.createIndex(index, index);
        }
      }
      // Only tables created by this upgrade can prove they were never cleared.
      for (const name of created) {
        tx.objectStore(APP_DB_STORES.CONFIG).put({
          key: LEGACY_MIGRATION_PREFIX + name,
          state: 'new',
          revision: 0,
        });
      }
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(request.error);
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      const db = request.result;
      if (expired) {
        db.close();
        return;
      }
      db.onversionchange = () => {
        db.close();
        if (connection === db) connection = undefined;
      };
      db.onclose = () => {
        if (connection === db) connection = undefined;
      };
      resolve(db);
    };
  });
}

async function connect(): Promise<IDBDatabase> {
  // Open the installed version first. Healthy v1 databases must stay readable by v1 clients.
  let db = await open();
  if (!hasSchema(db)) {
    db.close();
    try {
      db = await open(db.version + 1);
    } catch (error) {
      if ((error as DOMException).name !== 'VersionError') throw error;
      db = await open(); // Another tab finished an upgrade in the meantime.
    }
    if (!hasSchema(db)) {
      db.close();
      throw new Error('任务数据库结构不完整');
    }
  }
  connection = db;
  return db;
}

export function getAppDB(): Promise<IDBDatabase> {
  if (connection) return Promise.resolve(connection);
  if (!opening) {
    opening = connect().finally(() => {
      opening = undefined;
    });
  }
  return opening;
}

export function closeAppDB(): void {
  connection?.close();
  connection = undefined;
}
