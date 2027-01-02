import { describe, expect, it, vi } from 'vitest';
import { chatService } from '../chat-service';
import { resolveInvocationPlanFromRoute } from '../provider-routing';
import { normalizeDirectorRead, runProviderDirector } from './provider-engine';
import { parseDirectorResponse } from './runtime';

vi.mock('../chat-service', () => ({ chatService: { sendChatMessage: vi.fn() } }));
vi.mock('../provider-routing', () => ({ resolveInvocationPlanFromRoute: vi.fn(() => ({ binding: { metadata: { text: { supportsImageInput: true, maxImageCount: 2 } } } })), supportsTextBindingImageInput: (binding: any) => binding?.metadata?.text?.supportsImageInput === true, getTextBindingMaxImageCount: () => 2 }));

const query = JSON.stringify({
  content: '查询草稿',
  next: [{ mcp: 'canvas_read_context', args: { query: '铅笔' } }],
});

describe('provider read echo', () => {
  it('normalizes exactly two identical complete reads before recording history', () => {
    for (const gap of ['', '\n', '\r\n', ' \t\n  ']) {
      expect(normalizeDirectorRead(query + gap + query)).toBe(query);
    }
    expect(normalizeDirectorRead(query)).toBe(query);
    expect(() => parseDirectorResponse(query + query)).toThrow();
  });

  it('rejects ambiguous responses, duplicate edits and oversized reads', () => {
    const edit = JSON.stringify({
      content: '编辑',
      next: [{ mcp: 'canvas_apply_operations', args: {
        operations: [{ kind: 'create_text', text: '示例' }],
      } }],
    });
    for (const raw of [
      edit + edit,
      edit + '\n' + edit,
      query + '\n' + edit,
      query + '\r\n' + query.replace('铅笔', '纸张'),
      query + '\u00a0' + query,
      query + edit,
      query + query.replace('铅笔', '纸张'),
      query + query.slice(0, -1),
      query.repeat(3),
      query.replace('铅笔', '字'.repeat(32000)).repeat(2),
      query.replace('canvas_read_context', 'director_undo_operation').repeat(2),
      JSON.stringify({ content: '结束', next: [] }).repeat(2),
    ]) {
      expect(() => parseDirectorResponse(normalizeDirectorRead(raw))).toThrow();
    }
  });
});

describe('creation image delivery', () => {
  const image = { id: 'image', name: 'ref.png', type: 'image/png', data: 'data:image/png;base64,YWJj', isBlob: false, size: 3 };
  it('sends current images on every tool round without duplicating them into history', async () => {
    const runtime = { context: vi.fn(() => ({ elements: [], attachedImages: [{id: 'attachment:run:1', name: 'ref.png'}] })), runId: 'run', setAttachments: vi.fn(), execute: vi.fn(() => ({success: true})) };
    const requests: unknown[][] = [];
    vi.mocked(chatService.sendChatMessage).mockImplementation(async (...args) => {
      requests.push(structuredClone(args.slice(0, 3)));
      args[3]({type: 'content', content: requests.length === 1 ? query : '{"content":"完成","next":[]}'});
      args[3]({type: 'done'});
      return '';
    });
    await runProviderDirector({ runtime: runtime as never, attachments: [image], history: [], prompt: '参考此图', signal: new AbortController().signal, onProgress: () => undefined });
    expect(requests).toHaveLength(2);
    expect(requests.map(request => request[2])).toEqual([[image], [image]]);
    expect(JSON.stringify(requests[0][1])).toContain('attachment:run:1');
    expect(JSON.stringify(requests[1][0])).not.toContain(image.data);
    expect(runtime.setAttachments).toHaveBeenCalledWith([image]);
  });
  it('rejects models without image capability and excess image counts before requesting', async () => {
    vi.mocked(chatService.sendChatMessage).mockClear();
    const base = { runtime: { context: vi.fn() } as never, history: [], prompt: '参考', signal: new AbortController().signal, onProgress: () => undefined };
    await expect(runProviderDirector({...base, attachments: [image, image, image]})).rejects.toThrow('最多支持 2');
    vi.mocked(resolveInvocationPlanFromRoute).mockReturnValueOnce(undefined as never);
    await expect(runProviderDirector({...base, attachments: [image]})).rejects.toThrow('不支持参考图片');
    expect(chatService.sendChatMessage).not.toHaveBeenCalled();
  });
});
