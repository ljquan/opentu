// @vitest-environment jsdom
import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getBananaControls } from './nano-banana-controls';
import { ParametersDropdown } from './ParametersDropdown';
import { BananaMediaInput } from './BananaMediaInput';
import { NANO_BANANA_3_MODEL_ID } from '../../constants/nano-banana';

const { write, read, cacheVideo } = vi.hoisted(() => ({ write: vi.fn(), read: vi.fn(), cacheVideo: vi.fn() }));
vi.mock('../../services/unified-cache-service', () => ({
  unifiedCacheService: { getCachedBlob: read, cacheLocalMediaByContent: cacheVideo, cacheToCacheStorageOnly: write },
}));
vi.mock('../../services/provider-routing', async (original) => ({
  ...(await original<typeof import('../../services/provider-routing')>()),
  resolveInvocationPlanFromRoute: (_: string, ref: { profileId: string }) => ({
    provider: {
      profileId: ref.profileId,
      baseUrl:
        ref.profileId === 'gateway'
          ? 'https://gwgw.space'
          : 'https://bus2.tu-zi.com',
    },
    binding: { protocol: 'google.generateContent' },
  }),
}));
vi.mock('../shared/hover', () => ({
  HoverTip: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
afterEach(cleanup);
function Menu({ profileId }: { profileId: string }) {
  const [params, set] = React.useState<Record<string, string>>({
    size: '16x9',
    imageSize: '1K',
  });
  return (
    <ParametersDropdown
      modelId={NANO_BANANA_3_MODEL_ID}
      isOpen
      selectedParams={params}
      compatibleParams={getBananaControls({
        modelId: NANO_BANANA_3_MODEL_ID,
        profileId,
      })}
      onParamChange={(key, value) => set((prev) => ({ ...prev, [key]: value }))}
    />
  );
}
describe('Nano Banana 3 composer', () => {
  it('merges ordered canvas videos with restored clips and newly added documents', async () => {
    const { mergeBananaCanvasVideos } = await import('./nano-banana-canvas-media');
    const cached = '/__aitu_cache__/video/v.mp4';
    const old = { url: cached, name: 'before.mp4', afterImages: 0, fps: '1.5' };
    const pdf = { url: '/__aitu_cache__/banana-media/p.pdf', name: 'p.pdf' };
    read.mockResolvedValue(new Blob(['video'], { type: 'video/mp4' }));
    cacheVideo.mockResolvedValue({ url: cached });
    const merged = await mergeBananaCanvasVideos([
      { type: 'image', url: '/src', name: 'src' }, { type: 'video', url: '/clip', name: 'clip' },
    ], JSON.stringify([old, pdf]));
    expect(JSON.parse(merged)).toEqual([{ ...old, afterImages: 1 }, pdf]);
  });
  it('offers documented controls for each provider and switches to a valid upscale target', () => {
    const { unmount } = render(<Menu profileId="gateway" />);
    expect(screen.getByText('联网搜索')).toBeTruthy();
    expect(screen.getByText('栅格拆层')).toBeTruthy();
    expect(screen.queryByText('SVG 分层')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '放大' }));
    expect(screen.queryByText('图片尺寸')).toBeNull();
    expect(
      screen.queryByRole('button', { name: '1K' })
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: '2K', pressed: true })
    ).toBeTruthy();
    unmount();
    render(<Menu profileId="tuzi" />);
    expect(screen.getByText('SVG 分层')).toBeTruthy();
    expect(screen.queryByText('联网搜索')).toBeNull();
    expect(screen.queryByText('参考视频')).toBeNull();
    expect(screen.queryByLabelText('添加视频')).toBeNull();
  });
  it('shows restored Tuzi videos and opens the video picker without opening parameters', () => {
    const saved = JSON.stringify([{ url: '/__aitu_cache__/banana-media/v.video', name: '已有.mp4' }]);
    render(<BananaMediaInput gateway={false} value={saved} onChange={vi.fn()} />);
    expect(screen.getByText('已有.mp4')).toBeTruthy();
    const picker = screen.getByLabelText('添加视频');
    expect(picker.getAttribute('accept')).toBe('video/*');
    const click = vi.spyOn(picker, 'click');
    fireEvent.click(screen.getByRole('button', { name: '参考视频' }));
    expect(click).toHaveBeenCalledOnce();
    expect(screen.queryByText('片段设置')).toBeNull();
  });
  it('stores a cache reference, edits per-video timing, removes the file and reports write failures', async () => {
    write.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    function Attachments() {
      const [value, setValue] = React.useState('');
      return <BananaMediaInput gateway value={value} onChange={setValue} />;
    }
    render(<Attachments />);
    const file = new File(['movie'], 'clip.mp4', { type: 'video/mp4' });
    const input = screen.getByLabelText('添加视频或 PDF');
    expect(input.getAttribute('accept')).toBe('video/*,application/pdf');
    fireEvent.change(input, { target: { files: [file] } });
    await screen.findByText('clip.mp4');
    expect(write).toHaveBeenCalledWith(
      expect.stringMatching(/^\/__aitu_cache__\/banana-media\//),
      file
    );
    fireEvent.click(screen.getByText('片段设置'));
    const start = screen.getByLabelText('开始秒数') as HTMLInputElement;
    fireEvent.change(start, { target: { value: '1.5' } });
    expect(start.value).toBe('1.5');
    fireEvent.click(screen.getByRole('button', { name: '移除 clip.mp4' }));
    await waitFor(() => expect(screen.queryByText('clip.mp4')).toBeNull());
    fireEvent.change(input, { target: { files: [file] } });
    expect((await screen.findByRole('alert')).textContent).toContain(
      '保存到本地缓存失败'
    );
  });
});
