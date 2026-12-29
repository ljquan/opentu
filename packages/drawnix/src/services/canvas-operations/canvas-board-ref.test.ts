import { afterEach, describe, expect, it } from 'vitest';
import type { PlaitBoard } from '@plait/core';
import {
  clearCanvasBoard,
  getCanvasBoardBinding,
  setCanvasBoard,
} from './canvas-board-ref';

afterEach(() => setCanvasBoard(null));

describe('canvas board identity', () => {
  it('preserves logical identity when a legacy caller rebinds the same board without an id', () => {
    const board = {} as PlaitBoard;
    setCanvasBoard(board, 'board-a');
    const binding = getCanvasBoardBinding();
    setCanvasBoard(board);
    expect(getCanvasBoardBinding()).toBe(binding);
    expect(getCanvasBoardBinding()?.boardId).toBe('board-a');
    setCanvasBoard(board, 'board-b');
    expect(getCanvasBoardBinding()).not.toBe(binding);
    expect(getCanvasBoardBinding()?.boardId).toBe('board-b');
  });

  it('does not inherit another board id and ignores cleanup from a previous board', () => {
    const first = {} as PlaitBoard;
    const second = {} as PlaitBoard;
    setCanvasBoard(first, 'first');
    setCanvasBoard(second);
    expect(getCanvasBoardBinding()).toEqual({ board: second, boardId: null });
    clearCanvasBoard(first);
    expect(getCanvasBoardBinding()?.board).toBe(second);
    setCanvasBoard(second, null);
    clearCanvasBoard(second);
    expect(getCanvasBoardBinding()).toBeNull();
  });
});
