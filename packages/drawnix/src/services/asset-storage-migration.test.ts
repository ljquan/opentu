import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { Blob as NodeBlob } from 'node:buffer';

const f = vi.hoisted(() => ({
  rows: new Map<string, Record<string, unknown>>(),
  cache: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
  keys: vi.fn(),
  create: vi.fn(),
  checksum: vi.fn(),
}));
vi.mock('localforage', () => ({ default: { createInstance: f.create } }));
vi.mock('@aitu/utils', () => ({
  calculateBlobChecksum: f.checksum,
}));
vi.mock('./unified-cache-service', () => ({
  unifiedCacheService: { cacheMediaFromBlob: f.cache, getCachedBlob: f.read },
}));
vi.mock('../utils/umami-analytics', () => ({ analytics: { track: vi.fn() } }));

const legacy = (id: string) => ({
  id,
  type: 'IMAGE',
  source: 'LOCAL',
  name: `${id}.png`,
  mimeType: 'image/png',
  createdAt: 1,
  size: 5,
  category: 'CHARACTER',
  characterMeta: { name: 'Character' },
  blobData: new Blob(['image'], { type: 'image/png' }),
});
const service = async () =>
  (await import('./asset-storage-service')).assetStorageService;

beforeEach(() => {
  // jsdom's Blob has no arrayBuffer(); use readable bytes as browsers do.
  vi.stubGlobal('Blob', NodeBlob);
  vi.resetModules();
  vi.clearAllMocks();
  localStorage.clear();
  f.rows.clear();
  f.cache.mockReset().mockResolvedValue(undefined);
  f.checksum.mockReset().mockResolvedValue('content-hash');
  f.read.mockReset().mockResolvedValue(new Blob(['image']));
  f.keys.mockImplementation(async () => [...f.rows.keys()]);
  f.write.mockReset().mockImplementation(async (key, value) => {
    f.rows.set(key, value);
    return value;
  });
  f.create.mockReturnValue({
    keys: f.keys,
    getItem: async (key: string) => f.rows.get(key),
    setItem: f.write,
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('rescans incorrectly completed v4 libraries and preserves extended metadata', async () => {
  localStorage.setItem('drawnix_asset_migration_v4', 'done');
  f.rows.set('old', legacy('old'));
  const assets = await service();
  await assets.initialize();
  expect(f.rows.get('old')).toMatchObject({
    url: '/asset-library/content-content-hash.png',
    category: 'CHARACTER',
    characterMeta: { name: 'Character' },
  });
  expect(f.rows.get('old')).not.toHaveProperty('blobData');
  expect(localStorage.getItem('drawnix_asset_migration_v5')).toBe('done');
  expect((await assets.getAllAssets()).map((asset) => asset.id)).toEqual([
    'old',
  ]);
});

it('retains failed blobs and retries only unfinished rows', async () => {
  const old = legacy('failed');
  f.rows.set('failed', old);
  f.rows.set('ok', legacy('ok'));
  f.cache.mockRejectedValueOnce(new Error('temporary cache failure'));
  const assets = await service();
  await assets.initialize();
  expect(f.rows.get('failed')).toBe(old);
  expect(localStorage.getItem('drawnix_asset_migration_v5')).toBeNull();
  await assets.initialize();
  expect(f.cache).toHaveBeenCalledTimes(3);
  expect((await assets.getAllAssets()).map((asset) => asset.id)).toEqual([
    'failed',
    'ok',
  ]);
  expect(localStorage.getItem('drawnix_asset_migration_v5')).toBe('done');
});

it('retains unreadable source media and retries without committing a destination', async () => {
  const old = legacy('old');
  f.rows.set('old', old);
  vi.spyOn(old.blobData, 'arrayBuffer').mockRejectedValueOnce(
    new DOMException('Source body unavailable', 'NotFoundError')
  );
  const assets = await service();
  await assets.initialize();
  expect(f.rows.get('old')).toBe(old);
  expect(f.cache).not.toHaveBeenCalled();
  expect(f.write).not.toHaveBeenCalled();
  expect(localStorage.getItem('drawnix_asset_migration_v5')).toBeNull();
  await assets.initialize();
  expect(f.rows.get('old')).not.toHaveProperty('blobData');
  expect(localStorage.getItem('drawnix_asset_migration_v5')).toBe('done');
});

it('keeps original data when metadata persistence fails after caching', async () => {
  const old = legacy('old');
  f.rows.set('old', old);
  f.write.mockRejectedValueOnce(new Error('temporary metadata failure'));
  const assets = await service();
  await assets.initialize();
  expect(f.rows.get('old')).toBe(old);
  expect(localStorage.getItem('drawnix_asset_migration_v5')).toBeNull();
  await assets.initialize();
  expect(f.rows.get('old')).not.toHaveProperty('blobData');
});

it('shares concurrent initialization and avoids rescanning completed libraries', async () => {
  f.rows.set('old', legacy('old'));
  const assets = await service();
  await Promise.all([
    assets.initialize(),
    assets.initialize(),
    assets.initialize(),
  ]);
  await assets.initialize();
  expect(f.create).toHaveBeenCalledTimes(1);
  expect(f.cache).toHaveBeenCalledTimes(1);
  expect(f.keys).toHaveBeenCalledTimes(1);
});

it('waits for an in-flight migration before listing assets', async () => {
  f.rows.set('old', legacy('old'));
  let finishWrite!: () => void;
  f.cache.mockImplementationOnce(() => new Promise<void>((resolve) => { finishWrite = resolve; }));
  const assets = await service();
  const initializing = assets.initialize();
  await vi.waitFor(() => expect(f.cache).toHaveBeenCalledOnce());
  let listed = false;
  const listing = assets.getAllAssets().then((rows) => { listed = true; return rows; });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const listedBeforeCommit = listed;
  finishWrite();
  await initializing;
  expect(listedBeforeCommit).toBe(false);
  expect((await listing).map((row) => row.id)).toEqual(['old']);
  expect(console.error).not.toHaveBeenCalled();
});

it('leaves current-format records unchanged and tolerates unavailable localStorage', async () => {
  const current = {
    ...legacy('current'),
    blobData: undefined,
    url: '/asset-library/current.png',
  };
  f.rows.set('current', current);
  f.rows.set('old', legacy('old'));
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('denied');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('denied');
  });
  const assets = await service();
  await assets.initialize();
  expect(f.rows.get('current')).toBe(current);
  expect(f.rows.get('old')).not.toHaveProperty('blobData');
  await assets.initialize();
  expect(f.cache).toHaveBeenCalledTimes(1);
});

it('retries a failed database scan without recording completion', async () => {
  f.rows.set('old', legacy('old'));
  f.keys.mockRejectedValueOnce(new Error('database temporarily unavailable'));
  const assets = await service();
  await assets.initialize();
  expect(localStorage.getItem('drawnix_asset_migration_v5')).toBeNull();
  await assets.initialize();
  expect(f.rows.get('old')).not.toHaveProperty('blobData');
});

it('retains legacy data when a paused cache writer resolves without storing', async () => {
  const old = legacy('old');
  f.rows.set('old', old);
  f.read.mockResolvedValueOnce(null);
  const assets = await service();
  await assets.initialize();
  expect(f.rows.get('old')).toBe(old);
  expect(f.write).not.toHaveBeenCalled();
  expect(localStorage.getItem('drawnix_asset_migration_v5')).toBeNull();
  await assets.initialize();
  expect(f.rows.get('old')).not.toHaveProperty('blobData');
  expect(f.read).toHaveBeenCalledWith(
    '/asset-library/content-content-hash.png',
    { allowNetwork: false }
  );
});

it.each(['unreadable', 'different-content'])(
  'retains original media when readback is %s despite matching size',
  async (failure) => {
    const old = legacy('old');
    f.rows.set('old', old);
    // Blob metadata remains available even when the persisted body cannot be read.
    expect((await f.read()).size).toBe(old.blobData.size);
    f.checksum.mockResolvedValueOnce('content-hash');
    if (failure === 'unreadable') {
      f.checksum.mockRejectedValueOnce(
        new DOMException('Blob body unavailable', 'NotFoundError')
      );
    } else {
      f.checksum.mockResolvedValueOnce('different-content-hash');
    }
    const assets = await service();
    await assets.initialize();
    expect(f.rows.get('old')).toBe(old);
    expect(f.write).not.toHaveBeenCalled();
    expect(localStorage.getItem('drawnix_asset_migration_v5')).toBeNull();
    await assets.initialize();
    expect(f.rows.get('old')).not.toHaveProperty('blobData');
    expect(localStorage.getItem('drawnix_asset_migration_v5')).toBe('done');
  }
);
