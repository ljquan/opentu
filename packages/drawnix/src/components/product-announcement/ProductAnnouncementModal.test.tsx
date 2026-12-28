import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductAnnouncementModal } from './ProductAnnouncementModal';

const mocks = vi.hoisted(() => ({
  openDialog: vi.fn(),
  useTaskQueue: vi.fn(),
  useDrawnix: vi.fn(),
  acknowledgeAnnouncement: vi.fn(),
  images: [] as Array<{
    onload: ((event: Event) => void) | null;
    onerror: ((event: Event) => void) | null;
    src: string;
  }>,
}));

class MockImage {
  onload: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  src = '';

  constructor() {
    mocks.images.push(this);
  }
}

vi.mock('../../services/product-announcement-service', () => ({
  acknowledgeAnnouncement: mocks.acknowledgeAnnouncement,
  getUnseenActiveAnnouncement: () => ({
    id: 'muse-video-2-0',
    image: '/muse-poster.webp',
    action: { type: 'open-video-model', modelId: 'muse-video-2.0' },
    content: {
      zh: {
        eyebrow: '全新视频模型',
        title: 'Muse Video 2.0',
        description: '试试新模型',
        detail: '720p',
        actionLabel: '体验 Muse Video 2.0',
        imageAlt: '落日海岸上的红裙人物',
      },
      en: {
        eyebrow: 'NEW',
        title: 'Muse Video 2.0',
        description: 'Try the new model',
        detail: '720p',
        actionLabel: 'Try Muse Video 2.0',
        imageAlt: 'Sunset shore',
      },
    },
  }),
}));

vi.mock('../../hooks/useTaskQueue', () => ({
  useTaskQueue: mocks.useTaskQueue,
}));

vi.mock('../../hooks/use-drawnix', () => ({
  DialogType: { aiVideoGeneration: 'aiVideoGeneration' },
  useDrawnix: mocks.useDrawnix,
}));

vi.mock('../../i18n', () => ({
  useI18n: () => ({
    language: 'zh',
    t: (key: string) => (key === 'announcement.close' ? '关闭公告' : '知道了'),
  }),
}));

vi.mock('tdesign-react', () => ({
  Button: ({
    children,
    onClick,
  }: React.PropsWithChildren<{ onClick?: () => void }>) => (
    <button onClick={onClick}>{children}</button>
  ),
  Dialog: ({
    children,
    visible,
  }: React.PropsWithChildren<{ visible?: boolean }>) =>
    visible ? <div role="dialog">{children}</div> : null,
}));

describe('ProductAnnouncementModal', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    mocks.images = [];
    vi.stubGlobal('Image', MockImage);
    mocks.openDialog.mockReset();
    mocks.acknowledgeAnnouncement.mockReset();
    mocks.useTaskQueue.mockReturnValue({ activeTasks: [], isLoading: false });
    mocks.useDrawnix.mockReturnValue({
      appState: { openDialogTypes: new Set() },
      openDialog: mocks.openDialog,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('waits for app readiness and opens video generation with Muse selected', () => {
    const { unmount } = render(<ProductAnnouncementModal />);

    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => vi.advanceTimersByTime(1200));
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => mocks.images.at(-1)?.onload?.(new Event('load')));
    expect(screen.getByText('Muse Video 2.0')).toBeTruthy();

    fireEvent.click(screen.getByText('体验 Muse Video 2.0'));

    expect(mocks.openDialog).toHaveBeenCalledWith('aiVideoGeneration', {
      initialModel: 'muse-video-2.0',
    });
    expect(mocks.acknowledgeAnnouncement).toHaveBeenCalledWith(
      'muse-video-2-0'
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();
  });

  it('does not show while tasks are loading or a blocking dialog is open', () => {
    mocks.useTaskQueue.mockReturnValue({ activeTasks: [], isLoading: true });
    mocks.useDrawnix.mockReturnValue({
      appState: { openDialogTypes: new Set() },
      openDialog: mocks.openDialog,
    });
    const { rerender } = render(<ProductAnnouncementModal />);
    act(() => vi.advanceTimersByTime(1500));
    expect(screen.queryByRole('dialog')).toBeNull();

    mocks.useTaskQueue.mockReturnValue({ activeTasks: [], isLoading: false });
    mocks.useDrawnix.mockReturnValue({
      appState: { openDialogTypes: new Set(['aiVideoGeneration']) },
      openDialog: mocks.openDialog,
    });
    rerender(<ProductAnnouncementModal />);
    act(() => vi.advanceTimersByTime(1500));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('waits for active generation tasks and then presents the announcement', () => {
    mocks.useTaskQueue.mockReturnValue({
      activeTasks: [{ id: 'task-1' }],
      isLoading: false,
    });
    const { rerender } = render(<ProductAnnouncementModal />);
    act(() => vi.advanceTimersByTime(1500));
    expect(screen.queryByRole('dialog')).toBeNull();

    mocks.useTaskQueue.mockReturnValue({ activeTasks: [], isLoading: false });
    rerender(<ProductAnnouncementModal />);
    act(() => vi.advanceTimersByTime(1200));
    act(() => mocks.images.at(-1)?.onload?.(new Event('load')));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it.each(['openSettings', 'openCleanConfirm', 'generation'])(
    'defers a visible announcement during %s without acknowledging it',
    (reason) => {
      const { rerender } = render(<ProductAnnouncementModal />);
      act(() => vi.advanceTimersByTime(1200));
      act(() => mocks.images.at(-1)?.onload?.(new Event('load')));
      expect(screen.getByRole('dialog')).toBeTruthy();

      const appState = { openDialogTypes: new Set(), [reason]: true };
      mocks.useDrawnix.mockReturnValue({ appState });
      if (reason === 'generation') {
        mocks.useTaskQueue.mockReturnValue({
          activeTasks: [{ id: 'task-1' }],
          isLoading: false,
        });
      }
      rerender(<ProductAnnouncementModal />);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(mocks.acknowledgeAnnouncement).not.toHaveBeenCalled();

      mocks.useDrawnix.mockReturnValue({
        appState: { openDialogTypes: new Set() },
      });
      mocks.useTaskQueue.mockReturnValue({ activeTasks: [], isLoading: false });
      rerender(<ProductAnnouncementModal />);
      act(() => vi.advanceTimersByTime(1200));
      act(() => mocks.images.at(-1)?.onload?.(new Event('load')));
      expect(screen.getByRole('dialog')).toBeTruthy();
    }
  );

  it('does not show or acknowledge the announcement when its image fails to load', () => {
    render(<ProductAnnouncementModal />);
    act(() => vi.advanceTimersByTime(1200));

    expect(mocks.images[0].src).toBe('/muse-poster.webp');
    act(() => mocks.images[0].onerror?.(new Event('error')));
    expect(screen.queryByText('Muse Video 2.0')).toBeNull();
    expect(screen.queryByAltText(/落日海岸/)).toBeNull();
    expect(mocks.acknowledgeAnnouncement).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('hides a broken rendered image without marking the announcement read', () => {
    render(<ProductAnnouncementModal />);
    act(() => vi.advanceTimersByTime(1200));
    act(() => mocks.images[0].onload?.(new Event('load')));
    fireEvent.error(screen.getByRole('img'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.acknowledgeAnnouncement).not.toHaveBeenCalled();
  });

  it('acknowledges a loaded announcement when the close control is used', () => {
    render(<ProductAnnouncementModal />);
    act(() => vi.advanceTimersByTime(1200));
    act(() => mocks.images[0].onload?.(new Event('load')));
    fireEvent.click(screen.getByRole('button', { name: '关闭公告' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.acknowledgeAnnouncement).toHaveBeenCalledWith(
      'muse-video-2-0'
    );
  });
});
