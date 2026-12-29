import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { workspaceStorageService as db } from './workspace-storage-service';
import { workspaceService as ws } from './workspace-service';
import type { Board } from '../types/workspace.types';
afterEach(() => {
  vi.restoreAllMocks();
});
const node = (id: string) =>
  ({
    id,
    type: 'geometry',
    shape: 'text',
    points: [
      [0, 0],
      [100, 60],
    ],
  } as Board['elements'][number]);
const fresh = async () => {
  await ws.initialize();
  const board = await ws.createBoard({
    name: crypto.randomUUID(),
    elements: [node('base')],
  });
  await ws.switchBoard(board.id);
  return board;
};
it('does not delete an unseen remote addition on second local save', async () => {
  const board = await fresh();
  await db.saveBoard(
    { ...board, elements: [...board.elements, node('remote')] },
    { mergeBase: board.elements }
  );
  const local = [...board.elements, node('mine')];
  await ws.saveBoard(board.id, { children: local });
  expect((await db.loadBoard(board.id))?.elements.map((e) => e.id)).toContain(
    'remote'
  );
  await ws.saveBoard(board.id, { children: [...local, node('mine2')] });
  expect((await db.loadBoard(board.id))?.elements.map((e) => e.id)).toContain(
    'remote'
  );
});
it('retains an unchanged new node after a failed save and retry', async () => {
  const board = await fresh();
  const children = [...board.elements, node('unsaved')];
  vi.spyOn(db, 'saveBoard').mockRejectedValueOnce(new Error('quota'));
  await expect(ws.saveBoard(board.id, { children })).rejects.toThrow('quota');
  await ws.saveBoard(board.id, { children });
  expect((await db.loadBoard(board.id))?.elements.map((e) => e.id)).toContain(
    'unsaved'
  );
});
it('drops recovery when board is deleted and restored from backup', async () => {
  const board = await fresh();
  await db.saveBoard(
    { ...board, elements: [...board.elements, node('deleted')] },
    { mergeBase: board.elements }
  );
  await db.deleteBoard(board.id);
  await db.saveBoard(board);
  expect(
    (await db.loadBoard(board.id))?.elements.map((e) => e.id)
  ).not.toContain('deleted');
});
it('evicts old board snapshots when switching through multiple boards', async () => {
  for (let i = 0; i < 6; i++) await fresh();
  expect(ws['boardElementSnapshots'].size).toBeLessThanOrEqual(3);
});

vi.mock('./github-sync/sync-engine', () => ({
  syncEngine: { syncBoardDeletion: async () => ({ success: true }) },
}));
const ids = async (id: string) =>
  (await db.loadBoard(id))?.elements.map((e) => e.id);
const save = (id: string, children: Board['elements']) =>
  ws.saveBoard(id, { children });
it('queued failed save retains additions on next writer', async () => {
  const b = await fresh();
  const first = [...b.elements, node('first')];
  vi.spyOn(db, 'saveBoard').mockRejectedValueOnce(new Error('quota'));
  const results = await Promise.allSettled([
    save(b.id, first),
    save(b.id, [...first, node('second')]),
  ]);
  expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled']);
  expect(await ids(b.id)).toEqual(['base', 'first', 'second']);
});
it('queued true deletion of local addition survives remote insertion', async () => {
  const b = await fresh();
  const first = [...b.elements, node('first')];
  await db.saveBoard(
    { ...b, elements: [...b.elements, node('remote')] },
    { mergeBase: b.elements }
  );
  await Promise.all([
    save(b.id, first),
    save(b.id, [...b.elements, node('second')]),
  ]);
  expect(await ids(b.id)).toEqual(['base', 'remote', 'second']);
});
it('delete wins over pending saves', async () => {
  const b = await fresh();
  const first = save(b.id, [...b.elements, node('first')]);
  const second = save(b.id, [...b.elements, node('first'), node('second')]);
  await ws.deleteBoard(b.id);
  await Promise.allSettled([first, second]);
  expect(await db.loadBoard(b.id)).toBeNull();
});
it('switching back with a merged cache allows deleting a now visible remote node', async () => {
  const b = await fresh();
  await db.saveBoard(
    { ...b, elements: [...b.elements, node('remote')] },
    { mergeBase: b.elements }
  );
  await save(b.id, [...b.elements, node('mine')]);
  await fresh();
  const current = await ws.switchBoard(b.id);
  expect(current.elements.map((e) => e.id)).toContain('remote');
  await save(
    b.id,
    current.elements.filter((e) => e.id !== 'remote')
  );
  expect(await ids(b.id)).not.toContain('remote');
});
it('a late local save does not bring back a deleted board from a second tab', async () => {
  const b = await fresh();
  await db.deleteBoard(b.id);
  await expect(save(b.id, [...b.elements, node('mine')])).rejects.toThrow(
    'deleted'
  );
  expect(await db.loadBoard(b.id)).toBeNull();
});
