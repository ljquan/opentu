import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TaskItem } from './TaskItem';
import { TaskStatus, TaskType, type Task } from '../../types/task.types';

const createTask = vi.hoisted(() => vi.fn());
vi.mock('../../services/task-queue', () => ({
  taskQueueService: { createTask },
}));
vi.mock('../../hooks/useUnifiedCache', () => ({ useUnifiedCache: () => ({}) }));
vi.mock('../../hooks/useMediaCache', () => ({ useMediaUrl: () => ({}) }));
vi.mock('../../hooks/useThumbnailUrl', () => ({ useThumbnailUrl: () => '' }));
vi.mock('../shared/VideoPosterPreview', () => ({
  VideoPosterPreview: () => null,
}));
vi.mock('../shared', () => ({
  HoverTip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('tdesign-react', () => ({
  MessagePlugin: { success: vi.fn(), error: vi.fn() },
  Button: ({
    children,
    disabled,
    onClick,
    'aria-label': label,
  }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button aria-label={label} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  ),
  Tag: () => null,
  Checkbox: () => null,
}));

afterEach(() => {
  cleanup();
  createTask.mockReset();
  vi.restoreAllMocks();
});

const model = 'kling-4.5-preview';
const task = {
  id: 'local1',
  type: TaskType.VIDEO,
  status: TaskStatus.COMPLETED,
  remoteId: 'task_draft',
  createdAt: Date.now(),
  updatedAt: Date.now(),
  params: {
    model,
    size: '480p',
    prompt: 'animate',
    modelRef: { modelId: model, profileId: 'provider' },
  },
  result: { url: 'https://example.org/draft.mp4', format: 'mp4', size: 123 },
} as Task;

it('asks for paid upgrade confirmation and preserves the source model reference', async () => {
  const confirm = vi
    .spyOn(window, 'confirm')
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true);
  render(<TaskItem task={task} isCompact />);
  const button = screen.getByRole('button', { name: '转为 1080p 正片' });
  fireEvent.click(button);
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('单独计费'));
  expect(createTask).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1));
  expect(createTask).toHaveBeenCalledWith(
    {
      model,
      size: '1080p',
      prompt: '',
      modelRef: task.params.modelRef,
      params: { draft_task_id: 'task_draft' },
      sourceLocalTaskId: task.id,
    },
    TaskType.VIDEO
  );
});

it('disables expired drafts', () => {
  render(
    <TaskItem
      task={{
        ...task,
        result: { ...task.result!, upgradeExpiresAt: Date.now() - 1 },
      }}
      isCompact
    />
  );
  expect(
    screen
      .getByRole('button', { name: '转为 1080p 正片' })
      .hasAttribute('disabled')
  ).toBe(true);
});

it('blocks retry until a cancelled submission has a remote ID', () => {
  const cancelled = { ...task, status: TaskStatus.CANCELLED, result: undefined };
  const retry = vi.fn();
  const { rerender } = render(<TaskItem isCompact onRetry={retry}
    task={{ ...cancelled, remoteId: undefined }} />);
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull();
  expect(screen.getByText(/受理结果未知/)).toBeTruthy();
  rerender(<TaskItem task={cancelled} isCompact onRetry={retry} />);
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(retry).toHaveBeenCalledWith(task.id);
});
