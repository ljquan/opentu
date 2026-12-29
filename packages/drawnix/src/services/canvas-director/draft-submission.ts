import type { PlaitBoard } from '@plait/core';
import {
  isGenerationNode,
  snapshotGenerationReferences,
  validateGenerationNode,
  type GenerationNodeData,
} from '../generation-node';

/** Transient confirmation only. Never store the board, callbacks or approvals. */
export interface ConfirmedCanvasDraft {
  board: PlaitBoard;
  boardId: string;
  nodeId: string;
  originalData: string;
  data: GenerationNodeData;
  isCurrent: () => boolean;
  beforeCommit?: (workflowId: string) => Promise<void>;
}

export function assertConfirmedCanvasDraft(
  confirmation: ConfirmedCanvasDraft,
  board: PlaitBoard | null,
  boardId: string | null | undefined,
  consumed = false
): void {
  if (
    !confirmation.isCurrent() ||
    board !== confirmation.board ||
    boardId !== confirmation.boardId
  )
    throw new Error('画板、会话或创作模式已切换，请重新确认生成');
  if (board.options.readonly) throw new Error('只读画板不能生成');
  if (consumed) return;
  const node = board.children.find(
    (element) => element.id === confirmation.nodeId
  );
  if (
    !isGenerationNode(node) ||
    node.locked ||
    node.groupId ||
    node.frameId ||
    JSON.stringify(node.generationNode) !== confirmation.originalData
  )
    throw new Error('草稿已修改、提交、锁定或删除，请重新确认生成');
  const errors = validateGenerationNode(node.generationNode, board.children);
  if (errors.length) throw new Error(errors.join('；'));
  const references = snapshotGenerationReferences(
    node.generationNode,
    board.children
  );
  if (
    JSON.stringify(references) !== JSON.stringify(confirmation.data.references)
  )
    throw new Error('参考图片已变化，请重新确认生成');
}
