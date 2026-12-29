import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TuziGallerySubmitDialog } from './TuziGallerySubmitDialog';
import { TaskStatus, TaskType, type Task } from '../../types/task.types';
import type { GalleryAccess } from '../../hooks/useTuziGalleryAccess';

const mocks = vi.hoisted(() => ({ read: vi.fn(), submit: vi.fn(), current: vi.fn(), success: vi.fn(), close: vi.fn() }));
vi.mock('tdesign-react', () => ({
  Dialog: ({ children }: React.PropsWithChildren) => <div role="dialog">{children}</div>,
  Button: ({ children, type, disabled, onClick }: React.ButtonHTMLAttributes<HTMLButtonElement>) =>
    <button type={type} disabled={disabled} onClick={onClick}>{children}</button>,
  MessagePlugin: { success: mocks.success },
}));
vi.mock('../../services/tuzi-gallery-media', () => ({
  galleryResultUrls: () => ['blob:first', 'blob:second'],
  readGalleryWork: mocks.read,
}));

function openDialog() {
  const task = {
    id: 'task-1', type: TaskType.IMAGE, status: TaskStatus.COMPLETED,
    params: { model: 'model', prompt: 'Original', title: 'Lighthouse' },
    result: { url: 'blob:first' }, createdAt: 1, updatedAt: 1,
  } as Task;
  const access = {
    client: { isCurrentGalleryAccount: mocks.current, submitGalleryCase: mocks.submit },
    categories: [{ slug: 'travel', name: '旅行' }],
  } as unknown as GalleryAccess;
  render(<TuziGallerySubmitDialog task={task} access={access} onClose={mocks.close} />);
}

const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.click(screen.getByRole('button', { name: '提交审核' }));

async function fill() {
  await screen.findByAltText('待投稿作品');
  change('署名', 'Creator');
  change('作品说明', 'A generated landscape');
  change('分类', 'travel');
  fireEvent.click(screen.getByRole('checkbox'));
}

describe('TuziGallerySubmitDialog', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.current.mockReturnValue(true);
    mocks.read.mockImplementation(async (_kind, source) => new File([source], 'work.png', { type: 'image/png' }));
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = vi.fn(() => 'blob:preview');
      static revokeObjectURL = vi.fn();
    });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('uses only the selected file and edited fields and prevents double submission', async () => {
    let finish!: (id: number) => void;
    mocks.submit.mockReturnValue(new Promise<number>((resolve) => { finish = resolve; }));
    openDialog();
    await screen.findByAltText('待投稿作品');
    change('作品', '1');
    await fill();
    change('模型', 'edited model');
    change('提示词', 'edited prompt');
    submit();
    submit();
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    const form: FormData = mocks.submit.mock.calls[0][0];
    expect(form.get('work')).toBe(await mocks.read.mock.results[1].value);
    expect(form.get('prompt')).toBe('edited prompt');
    expect(form.get('model_name')).toBe('edited model');
    expect(form.get('consent')).toBe('true');
    expect(form.get('topic')).toBe('travel');
    await act(async () => finish(321));
    expect(mocks.success).toHaveBeenCalledWith(expect.stringContaining('321，等待审核'));
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });

  it('retains fields through failed media reads and retryable server errors', async () => {
    mocks.read.mockRejectedValueOnce(new Error('读取失败'));
    mocks.submit.mockRejectedValueOnce({ code: 'REQUEST_FAILED', status: 400 }).mockResolvedValueOnce(322);
    openDialog();
    change('标题', 'Revised title');
    fireEvent.click(await screen.findByText('重新读取'));
    await fill();
    submit();
    await screen.findByText(/案例库未接受投稿/);
    expect(screen.getByDisplayValue('Revised title')).toBeTruthy();
    submit();
    await waitFor(() => expect(mocks.close).toHaveBeenCalledTimes(1));
    expect(mocks.submit).toHaveBeenCalledTimes(2);
  });

  it('requires consent, preserves long prompts and blocks a changed account', async () => {
    openDialog();
    await fill();
    fireEvent.click(screen.getByRole('checkbox'));
    submit();
    await screen.findByText(/勾选展示授权/);
    fireEvent.click(screen.getByRole('checkbox'));
    change('提示词', '星'.repeat(8001));
    submit();
    await screen.findByText(/最多 8000 字/);
    expect(screen.getByDisplayValue('星'.repeat(8001))).toBeTruthy();
    change('提示词', 'edited');
    mocks.current.mockReturnValue(false);
    submit();
    await screen.findByText(/账户已变化/);
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it('does not retry ambiguous uploads automatically', async () => {
    mocks.submit.mockRejectedValue({ code: 'REQUEST_FAILED' });
    openDialog();
    await fill();
    submit();
    await screen.findByText(/我的投稿/);
    submit();
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    expect(mocks.close).not.toHaveBeenCalled();
  });
});
