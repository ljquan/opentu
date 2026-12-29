import {
  addSelectedElement,
  clearSelectedElement,
  PlaitHistoryBoard,
  RectangleClient,
  Transforms,
  type PlaitBoard,
  type PlaitElement,
} from '@plait/core';
import {
  buildGenerationNode,
  isGenerationSource,
  notifyGenerationNodeChange,
  remapGenerationNode,
} from '../generation-node';
import { readGenerationOrigin } from '../generation-node-lifecycle';
import { resolveImageGenerationAnchorAvailablePosition } from '../../utils/image-generation-anchor-placement';

export function resultInput(element: PlaitElement) {
  if (
    element.type !== 'image' ||
    !element.url ||
    element.isAudio ||
    !element.points?.length
  )
    return;
  return readGenerationOrigin(element)?.draft.generationNode;
}

export function canReferenceResult(element: PlaitElement) {
  return (
    resultInput(element)?.generationType === 'image' &&
    isGenerationSource(element)
  );
}

/** A new draft has its own identity, can be undone independently and carries no submission. */
export function createShotDraft(
  board: PlaitBoard,
  result: PlaitElement,
  action: 'redo' | 'image' | 'video'
) {
  const original = resultInput(result);
  if (!original || !board.children.includes(result))
    throw new Error('分镜结果已变化，请重新选择');
  if (board.options.readonly) throw new Error('只读画板不能创建草稿');
  if (action !== 'redo' && !canReferenceResult(result))
    throw new Error('需要图片结果作为参考');
  const rect = RectangleClient.getRectangleByPoints(result.points!);
  const point = resolveImageGenerationAnchorAvailablePosition(
    board,
    [rect.x + rect.width + 48, rect.y],
    { width: 344, height: 224 }
  );
  const draft = buildGenerationNode(
    board,
    point,
    action === 'redo' ? original.generationType : action,
    action === 'redo' ? undefined : result
  );
  if (action === 'redo') {
    const unchanged = new Map<string, string>();
    for (const ref of original.references) {
      const source = board.children.find(
        (element) => element.id === ref.sourceElementId
      );
      if (source && isGenerationSource(source) && source.url === ref.url)
        unchanged.set(source.id, source.id);
    }
    draft.generationNode = {
      ...remapGenerationNode(original, unchanged),
      count: 1,
    };
  } else {
    draft.generationNode.prompt = original.prompt;
  }
  PlaitHistoryBoard.withNewBatch(board, () =>
    Transforms.insertNode(board, draft, [board.children.length])
  );
  clearSelectedElement(board);
  addSelectedElement(board, draft);
  notifyGenerationNodeChange(board, draft.id);
  return draft;
}
