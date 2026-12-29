import 'fake-indexeddb/auto';
import localforage from 'localforage';
import { describe, expect, it } from 'vitest';
import { workspaceStorageService } from './workspace-storage-service';
import type { Board } from '../types/workspace.types';

const makeBoard = (id: string, elements: Board['elements']): Board => ({
  id,
  name: 'director recovery test',
  folderId: null,
  order: 0,
  createdAt: 1,
  updatedAt: Date.now(),
  elements,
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

describe('workspace director recovery protection', () => {
  it('keeps compact recovery records readable by the legacy recovery algorithm', async () => {
    const id = `compact-recovery-${crypto.randomUUID()}`;
    const base = Array.from({ length: 1000 }, (_, index) => node(`base-${index}`));
    await workspaceStorageService.saveBoard(makeBoard(id, base));
    const edited = { ...base[500], name: 'changed' };
    const added = node('new');
    const next = [...base.slice(0, 500), edited, ...base.slice(501), added];
    await workspaceStorageService.saveBoard(makeBoard(id, next), { mergeBase: base });
    const state = localforage.createInstance({ name: 'aitu-workspace', storeName: 'state', version: 8 });
    const recovery = await state.getItem<any>(`workspace_board_recovery:${id}`);
    expect(recovery.board.elements.map((item: any) => item.id)).toEqual(['base-500', 'new']);
    expect(recovery.baseElements.map((item: any) => item.id)).toEqual(['base-500']);
    // This is the old reader's exact recovery contract: base IDs suppress
    // intentional deletions while additions unseen by legacy writers survive.
    const missing = new Set(recovery.protectedIds);
    for (const element of recovery.baseElements) missing.delete(element.id);
    for (const element of base) missing.delete(element.id);
    expect(recovery.board.elements.filter((item: any) => missing.has(item.id))).toEqual([added]);
    await workspaceStorageService.saveBoard(makeBoard(id, base));
    expect((await workspaceStorageService.loadBoard(id))?.elements).toContainEqual(added);
  });

  it('still reads full recovery snapshots written by the previous version', async () => {
    const id = `legacy-recovery-${crypto.randomUUID()}`;
    const base = [node('base')];
    const added = node('new');
    await workspaceStorageService.saveBoard(makeBoard(id, base));
    const state = localforage.createInstance({ name: 'aitu-workspace', storeName: 'state', version: 8 });
    await state.setItem(`workspace_board_recovery:${id}`, {
      board: makeBoard(id, [...base, added]), baseElements: base,
      protectedIds: ['new'], savedAt: Date.now(),
    });
    expect((await workspaceStorageService.loadBoard(id))?.elements).toEqual([...base, added]);
  });

  it('does not resurrect a newly created node after its writer deletes it', async () => {
    const id = `director-recovery-${crypto.randomUUID()}`;
    const base = [node('base')];
    await workspaceStorageService.saveBoard(makeBoard(id, base));

    const withNewNode = [...base, node('new')];
    await workspaceStorageService.saveBoard(makeBoard(id, withNewNode), {
      mergeBase: base,
    });
    await workspaceStorageService.saveBoard(makeBoard(id, base), {
      mergeBase: withNewNode,
    });

    expect(
      (await workspaceStorageService.loadBoard(id))?.elements.map(
        (item) => item.id
      )
    ).toEqual(['base']);
  });

  it('preserves an unseen addition when a stale writer omits it', async () => {
    const id = `director-recovery-${crypto.randomUUID()}`;
    const base = [node('base')];
    await workspaceStorageService.saveBoard(makeBoard(id, base));
    const withNewNode = [...base, node('new')];
    await workspaceStorageService.saveBoard(makeBoard(id, withNewNode), {
      mergeBase: base,
    });

    // A legacy tab has no merge base and writes a snapshot that missed the new node.
    await workspaceStorageService.saveBoard(makeBoard(id, base));
    expect(
      (await workspaceStorageService.loadBoard(id))?.elements.map(
        (item) => item.id
      )
    ).toContain('new');
  });

  it('keeps a concurrent edit if a different tab deletes the old version', async () => {
    const id = `director-recovery-${crypto.randomUUID()}`;
    const base = [node('shared')];
    const edited = [{ ...base[0], name: 'remote edit' }];
    await workspaceStorageService.saveBoard(makeBoard(id, base));
    await workspaceStorageService.saveBoard(makeBoard(id, edited), {
      mergeBase: base,
    });
    await workspaceStorageService.saveBoard(makeBoard(id, []), {
      mergeBase: base,
    });
    expect(
      (await workspaceStorageService.loadBoard(id))?.elements
    ).toMatchObject(edited);
  });
});
