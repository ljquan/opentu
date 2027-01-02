import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  addSelectedElement,
  clearSelectedElement,
  type PlaitBoard,
} from '@plait/core';
import { DirectorReceipt } from '../DirectorReceipt';
import { toChatUIMessage } from '../../../hooks/chat-utils';
import { directorMessage } from '../../../services/canvas-director/history';
import { scrollToPoint } from '../../../utils/selection-utils';

vi.mock('@plait/core', async (original) => ({
  ...(await original<typeof import('@plait/core')>()),
  addSelectedElement: vi.fn(),
  clearSelectedElement: vi.fn(),
}));
vi.mock('../../../utils/selection-utils', () => ({ scrollToPoint: vi.fn() }));
const history = {
  version: 1 as const,
  boardId: 'board-a',
  runId: 'run-a',
  engine: 'provider' as const,
  state: 'completed' as const,
  steps: [
    {
      id: 'step-a',
      tool: 'canvas_apply_operations',
      success: true,
      elementIds: ['node-a'],
    },
  ],
};
const node = {
  id: 'node-a',
  type: 'geometry',
  points: [
    [0, 0],
    [344, 224],
  ],
  generationNode: {
    version: 1,
    generationType: 'image',
    prompt: '',
    params: {},
    count: 1,
    references: [],
  },
};
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it('retains validated existing history when restoring a saved message', () => {
  const message = directorMessage('session-a', 'msg-a', 1, history, '完成');
  expect(toChatUIMessage(message).director).toEqual(history);
  expect(
    toChatUIMessage({ ...message, director: { version: 2 } as never }).director
  ).toBeUndefined();
});
describe('receipt ownership and live targets', () => {
  it('selects one draft for editing while locating all associated objects', () => {
    const second = { ...node, id: 'node-b' };
    const board = { children: [node, second] } as PlaitBoard;
    const multiple = {
      ...history,
      steps: [{ ...history.steps[0], elementIds: ['node-a', 'node-b'] }],
    };
    render(
      <DirectorReceipt history={multiple} board={board} boardId="board-a" />
    );
    fireEvent.click(screen.getByText('检查草稿'));
    expect(addSelectedElement).toHaveBeenCalledTimes(1);
    expect(addSelectedElement).toHaveBeenCalledWith(board, node);
    vi.mocked(addSelectedElement).mockClear();
    fireEvent.click(screen.getByText('定位到画布'));
    expect(addSelectedElement).toHaveBeenCalledTimes(2);
  });
  it('never locates same-id objects on another board', () => {
    render(
      <DirectorReceipt
        history={history}
        board={{ children: [node] } as PlaitBoard}
        boardId="board-b"
      />
    );
    const button = screen.getByText('定位到画布') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(clearSelectedElement).not.toHaveBeenCalled();
  });
  it('locates only this run’s objects and resolves deletion at click time', () => {
    const board = {
      children: [node, { ...node, id: 'unrelated' }],
    } as PlaitBoard;
    render(
      <DirectorReceipt history={history} board={board} boardId="board-a" />
    );
    fireEvent.click(screen.getByText('定位到画布'));
    expect(addSelectedElement).toHaveBeenCalledTimes(1);
    expect(addSelectedElement).toHaveBeenCalledWith(board, node);
    expect(scrollToPoint).toHaveBeenCalledWith(board, [172, 112]);
    board.children = [];
    fireEvent.click(screen.getByText('定位到画布'));
    expect(screen.getByRole('status').textContent).toContain('已移除');
    expect(addSelectedElement).toHaveBeenCalledTimes(1);
  });
  it('finds a completed output through its original draft without replaying generation', () => {
    const output = {
      id: 'output',
      type: 'image',
      points: node.points,
      generationOrigin: { version: 1, draft: node },
    };
    const board = { children: [output] } as PlaitBoard;
    render(
      <DirectorReceipt history={history} board={board} boardId="board-a" />
    );
    fireEvent.click(screen.getByText('定位到画布'));
    expect(addSelectedElement).toHaveBeenCalledWith(board, output);
    fireEvent.click(screen.getByText('检查草稿'));
    expect(screen.getByRole('status').textContent).toContain('没有待确认草稿');
  });
});
