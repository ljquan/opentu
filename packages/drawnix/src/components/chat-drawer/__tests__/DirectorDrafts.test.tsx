import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { PlaitBoard } from '@plait/core';
import { DirectorDrafts } from '../DirectorDrafts';
import { GENERATION_NODE_CHANGE } from '../../../services/generation-node';

vi.mock('../../../contexts/ChatDrawerContext', () => ({
  useChatDrawer: () => ({
    submitGenerationFromDrawer: vi.fn(),
    generationSubmitterReady: true,
  }),
}));
vi.mock('../../../services/task-queue', () => ({
  taskQueueService: { getTask: vi.fn() },
}));
const draft = {
  id: 'draft',
  type: 'geometry',
  points: [
    [0, 0],
    [344, 224],
  ],
  generationNode: {
    version: 1,
    generationType: 'image',
    prompt: 'test draft',
    params: {},
    count: 1,
    references: [],
  },
};
afterEach(cleanup);
describe('board task summary', () => {
  it('starts collapsed, shows the full count and resets expansion on board switch', async () => {
    const board = {
      children: Array.from({ length: 30 }, (_, index) => ({
        ...draft,
        id: `draft-${index}`,
      })),
    } as PlaitBoard;
    const view = render(
      <DirectorDrafts board={board} boardId="a" sessionId="session" />
    );
    expect(screen.getByText('30 个待确认')).toBeTruthy();
    const details = view.container.querySelector('details')!;
    expect(details.open).toBe(false);
    details.open = true;
    fireEvent(details, new Event('toggle'));
    expect(screen.getAllByRole('checkbox')).toHaveLength(24);
    expect(screen.getByText(/显示最近 24 个草稿，共 30 个/)).toBeTruthy();
    view.rerender(
      <DirectorDrafts
        board={{ children: [draft] } as PlaitBoard}
        boardId="b"
        sessionId="session"
      />
    );
    await waitFor(() => expect(details.open).toBe(false));
    expect(screen.getByText('1 个待确认')).toBeTruthy();
  });
  it('keeps pending tasks visible and excludes cancelled workflows', () => {
    const board = {
      children: [
        {
          id: 'running',
          type: 'generation-anchor',
          phase: 'generating',
          generationOrigin: { version: 1, draft },
        },
        {
          id: 'cancelled',
          type: 'workzone',
          workflow: { status: 'cancelled' },
          generationOrigin: { version: 1, draft },
        },
      ],
    } as PlaitBoard;
    render(<DirectorDrafts board={board} boardId="a" />);
    expect(screen.getByText('1 个生成中')).toBeTruthy();
  });
  it('shows failures even when they cannot be retried from the sidebar', () => {
    const board = {
      children: [
        {
          id: 'failed-video',
          type: 'workzone',
          workflow: { status: 'failed' },
          generationOrigin: { version: 1, draft },
        },
      ],
    } as PlaitBoard;
    render(<DirectorDrafts board={board} boardId="a" />);
    expect(screen.getByText('1 个失败')).toBeTruthy();
  });
  it('ignores another board’s change notification', () => {
    const board = { children: [] } as unknown as PlaitBoard;
    render(<DirectorDrafts board={board} boardId="a" />);
    board.children.push(draft as never);
    fireEvent(
      window,
      new CustomEvent(GENERATION_NODE_CHANGE, {
        detail: { board: { children: [] } },
      })
    );
    expect(screen.queryByText('1 个待确认')).toBeNull();
    fireEvent(
      window,
      new CustomEvent(GENERATION_NODE_CHANGE, {
        detail: { board, dataChanged: false },
      })
    );
    expect(screen.queryByText('1 个待确认')).toBeNull();
    fireEvent(
      window,
      new CustomEvent(GENERATION_NODE_CHANGE, { detail: { board } })
    );
    expect(screen.getByText('1 个待确认')).toBeTruthy();
  });
});
