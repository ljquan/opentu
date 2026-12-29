import { describe, expect, it } from 'vitest';
import { mergeConcurrentBoardElements } from './canvas-board-merge';

const element = (id: string, text: string) =>
  ({ id, type: 'text', text } as any);

describe('mergeConcurrentBoardElements', () => {
  it('keeps independent additions from both tabs', () => {
    const result = mergeConcurrentBoardElements(
      [],
      [element('local', 'local')],
      [element('remote', 'remote')]
    );

    expect(result.elements.map((item) => item.id)).toEqual(['remote', 'local']);
    expect(result.preserved).toBe(1);
  });

  it('retains both versions when tabs edit the same element', () => {
    const result = mergeConcurrentBoardElements(
      [element('shared', 'base')],
      [element('shared', 'local edit')],
      [element('shared', 'remote edit')]
    );

    expect(result.elements).toHaveLength(2);
    expect(result.elements.map((item) => item.id)).toContain('shared');
    expect(result.elements.map((item) => (item as any).text)).toContain(
      'local edit'
    );
    expect(result.preserved).toBe(1);
  });

  it('returns the persisted snapshot when there are no local changes', () => {
    const result = mergeConcurrentBoardElements(
      [element('shared', 'same')],
      [element('shared', 'same')],
      [element('shared', 'same'), element('remote', 'new')]
    );

    expect(result.elements).toEqual([
      element('shared', 'same'),
      element('remote', 'new'),
    ]);
    expect(result.preserved).toBe(0);
  });

  it('preserves a local insertion at the bottom of the layer stack', () => {
    const a = element('a', 'a');
    const b = element('b', 'b');
    const inserted = element('inserted', 'inserted');

    const result = mergeConcurrentBoardElements(
      [a, b],
      [inserted, a, b],
      [a, b]
    );

    expect(result.elements.map((item) => item.id)).toEqual([
      'inserted',
      'a',
      'b',
    ]);
  });

  it('keeps a local deletion when the other tab still has the old element', () => {
    const result = mergeConcurrentBoardElements(
      [element('shared', 'same')],
      [],
      [element('shared', 'same')]
    );

    expect(result.elements).toEqual([]);
  });
});

describe('canvas layer order merges', () => {
  it('keeps local insertion runs before, between and after common layers', () => {
    const [a, b, x, y, z, r] = ['a', 'b', 'x', 'y', 'z', 'remote'].map((id) => element(id, id));
    expect(mergeConcurrentBoardElements([a, b], [x, a, y, b, z], [a, r, b]).elements)
      .toEqual([x, a, r, y, b, z]);
  });

  it('preserves consecutive local insertions when an anchor is remotely deleted', () => {
    const [a, b, x, y] = ['a', 'b', 'x', 'y'].map((id) => element(id, id));
    expect(mergeConcurrentBoardElements([a, b], [x, y, a, b], [b]).elements)
      .toEqual([x, y, b]);
  });

  it('persists a local reorder when remote storage still has the base ordering', () => {
    const base = ['a', 'b', 'c'].map((id) => ({
      ...element(id, id),
      type: 'geometry',
    }));
    const local = [base[2], base[0], base[1]];
    expect(
      mergeConcurrentBoardElements(base, local, base).elements.map(
        (item) => item.id
      )
    ).toEqual(['c', 'a', 'b']);
  });
  it('retains remotely added nodes while preserving an intentional local order', () => {
    const base = ['a', 'b', 'c'].map((id) => ({
      ...element(id, id),
      type: 'geometry',
    }));
    const local = [base[2], base[0], base[1]];
    const remote = [
      ...base,
      { ...element('remote', 'remote'), type: 'geometry' },
    ];
    expect(
      mergeConcurrentBoardElements(base, local, remote).elements.map(
        (item) => item.id
      )
    ).toEqual(['c', 'a', 'b', 'remote']);
  });
  it('keeps a remote insertion in the middle when local nodes move', () => {
    const [a, b, c, r] = ['a', 'b', 'c', 'r'].map((id) => element(id, id));
    expect(
      mergeConcurrentBoardElements([a, b, c], [c, a, b], [a, r, b, c]).elements
    ).toEqual([c, r, a, b]);
  });
  it('uses persisted order if both tabs reordered, retaining local content edits', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((id) => element(id, id));
    const edited = element('a', 'edited');
    expect(
      mergeConcurrentBoardElements([a, b, c], [c, edited, b], [b, a, c])
        .elements
    ).toEqual([b, edited, c]);
  });
});
