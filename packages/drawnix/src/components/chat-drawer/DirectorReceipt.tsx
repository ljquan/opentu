import { useState } from 'react';
import {
  addSelectedElement,
  clearSelectedElement,
  RectangleClient,
  type PlaitBoard,
} from '@plait/core';
import { readHistory } from '../../services/canvas-director/history';
import {
  isGenerationNode,
  notifyGenerationNodeChange,
  readGenerationOrigin,
} from '../../services/generation-node';
import { scrollToPoint } from '../../utils/selection-utils';

const STATE_LABELS = {
  review: '待核对',
  completed: '创作已完成',
  stopped: '已停止',
  failed: '创作未完成',
};

/** A receipt of this message's recorded edits; never replays historical tools. */
export function DirectorReceipt({
  history,
  board,
  boardId,
}: {
  history: unknown;
  board?: PlaitBoard | null;
  boardId?: string | null;
}) {
  const [notice, setNotice] = useState('');
  const record = readHistory(history);
  if (!record) return null;
  const ids = new Set(
    record.steps
      .filter((step) => step.success)
      .flatMap((step) => step.elementIds)
  );
  const sameBoard = !!board && record.boardId === boardId;
  const locate = (edit: boolean) => {
    if (!board || !sameBoard) return;
    // Resolve at click time: a draft may have become a result or been deleted.
    const elements = board.children.filter(
      (element) =>
        ids.has(element.id) ||
        ids.has(readGenerationOrigin(element)?.draft.id || '')
    );
    const targets = edit
      ? elements.filter(isGenerationNode).slice(0, 1)
      : elements;
    if (!targets.length) {
      setNotice(
        edit ? '这轮创作没有待确认草稿。' : '关联对象已移除，创作记录仍保留。'
      );
      return;
    }
    setNotice('');
    clearSelectedElement(board);
    targets.forEach((element) => addSelectedElement(board, element));
    const target = targets[0];
    if (target.points?.length) {
      const rect = RectangleClient.getRectangleByPoints(target.points);
      scrollToPoint(board, [rect.x + rect.width / 2, rect.y + rect.height / 2]);
    }
    if (edit) notifyGenerationNodeChange(board, target.id);
  };
  return (
    <section className="director-receipt" aria-label="本轮创作记录">
      <div className="director-receipt__heading">
        <strong>{STATE_LABELS[record.state]}</strong>
        <span>{ids.size} 个关联对象</span>
      </div>
      {!sameBoard && <p>此记录属于其他画板，请返回原画板查看。</p>}
      {ids.size > 0 && (
        <div className="director-receipt__actions">
          <button
            type="button"
            disabled={!sameBoard}
            onClick={() => locate(false)}
          >
            定位到画布
          </button>
          <button
            type="button"
            disabled={!sameBoard}
            onClick={() => locate(true)}
          >
            检查草稿
          </button>
        </div>
      )}
      {record.steps.length > 0 && (
        <details>
          <summary>操作记录 · {record.steps.length} 步</summary>
          <p>
            {record.steps.filter((step) => step.success).length} 步成功
            {record.steps.some((step) => !step.success)
              ? ` · ${
                  record.steps.filter((step) => !step.success).length
                } 步未完成，请核对上方说明`
              : ''}
          </p>
        </details>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
