import 'fake-indexeddb/auto';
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
