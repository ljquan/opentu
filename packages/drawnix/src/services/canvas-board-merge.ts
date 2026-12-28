import type { PlaitElement } from '@plait/core';

export interface CanvasBoardMergeResult {
  elements: PlaitElement[];
  preserved: number;
}

const same = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right);

/** Merge concurrent edits, retaining a lone local layer reorder and concurrent remote additions. */
export function mergeConcurrentBoardElements(
  baseElements: PlaitElement[],
  localElements: PlaitElement[],
  persistedElements: PlaitElement[]
): CanvasBoardMergeResult {
  const base = new Map(baseElements.map((item) => [item.id, item]));
  const local = new Map(localElements.map((item) => [item.id, item]));
  const persisted = new Map(persistedElements.map((item) => [item.id, item]));
  // Compare only surviving common nodes. Concurrent insertions or deletions
  // aren't reorder operations. When both tabs reorder, persisted order wins.
  const common = (id: string) =>
    base.has(id) && local.has(id) && persisted.has(id);
  const baseOrder = [...base.keys()].filter(common);
  const localOrder = [...local.keys()].filter(common);
  const useLocalOrder =
    !same(localOrder, baseOrder) &&
    same([...persisted.keys()].filter(common), baseOrder);
  let next = 0;
  const orderedIds = [
    ...Array.from(persisted.keys(), (id) =>
      useLocalOrder && common(id) ? localOrder[next++] : id
    ),
    ...[...local.keys()].filter((id) => !persisted.has(id)),
  ];
  const elements: PlaitElement[] = [];
  let preserved = 0;

  for (const id of orderedIds) {
    const before = base.get(id);
    const mine = local.get(id);
    const theirs = persisted.get(id);
    if (!before) {
      const chosen = theirs ?? mine;
      if (chosen) elements.push(chosen);
      if (mine && theirs && !same(mine, theirs)) {
        elements.push({ ...mine, id: `${id}-conflict-${crypto.randomUUID()}` });
        preserved += 1;
      } else if (mine && !theirs) preserved += 1;
      continue;
    }
    const localChanged = mine ? !same(mine, before) : true;
    const remoteChanged = theirs ? !same(theirs, before) : true;
    if (!mine && !theirs) continue;
    if (!mine) {
      if (theirs && remoteChanged) elements.push(theirs);
      continue;
    }
    if (!theirs) {
      if (localChanged) {
        elements.push(mine);
        preserved += 1;
      }
      continue;
    }
    if (localChanged && remoteChanged && !same(mine, theirs)) {
      elements.push(theirs, {
        ...mine,
        id: `${id}-conflict-${crypto.randomUUID()}`,
      });
      preserved += 1;
    } else {
      elements.push(localChanged ? mine : theirs);
    }
  }

  return { elements, preserved };
}
