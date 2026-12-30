import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatStorageService } from '../services/chat-storage-service';
import { chatService } from '../services/chat-service';
import { useChatHandler } from './useChatHandler';
import type { DrawnixBoard } from './use-drawnix';

const mocks = vi.hoisted(() => ({
  pending: [] as Array<{ callback: (event: { type: string; content?: string }) => void; resolve: () => void; signal: AbortSignal }>,
  execute: vi.fn(), updateMessage: vi.fn(async () => undefined), addMessage: vi.fn(), sequence: 0,
}));
vi.mock('../services/canvas-director/runtime', async (original) => {
  const actual = await original<typeof import('../services/canvas-director/runtime')>();
  return { ...actual, CanvasDirectorRuntime: class {
    runId = 'run-a'; boardId = 'board-a';
    constructor(_board: unknown, _id: string, _run: string, private current: () => boolean) {}
    setAttachments() { return undefined; }
    historySteps() { return []; }
    context() { if (!this.current()) throw new Error('stale run'); return { elements: [] }; }
    execute(id: string, call: unknown) { this.context(); return mocks.execute(id, call); }
  } };
});
vi.mock('../services/chat-storage-service', () => ({ chatStorageService: {
  getMessages: vi.fn(async () => []), addMessage: mocks.addMessage, updateMessage: mocks.updateMessage,
  getSession: vi.fn(async () => ({ messageCount: 0 })), updateSession: vi.fn(async () => undefined),
  generateId: () => 'assistant-' + (++mocks.sequence),
} }));
vi.mock('../services/chat-service', () => ({ chatService: {
  sendChatMessage: vi.fn(async (_history, _prompt, _attachments, callback, _model, _system, signal) => {
    await new Promise<void>(resolve => mocks.pending.push({ callback, resolve, signal }));
  }), stopGeneration: vi.fn(),
} }));
vi.mock('../services/agent', () => ({ generateSystemPrompt: () => 'prompt' }));
vi.mock('../mcp', () => ({ initializeMCP: vi.fn(), mcpRegistry: { executeTool: vi.fn() } }));
vi.mock('../services/provider-routing', async original => ({ ...await original(), resolveInvocationPlanFromRoute: () => ({binding:{metadata:{text:{supportsImageInput:true,maxImageCount:8}}}}) }));
vi.mock('./chat-utils', async original => ({
  ...await original(),
  WORKFLOW_MESSAGE_PREFIX: '[[WORKFLOW_MESSAGE]]', injectModelForGenerationTool: (tc: unknown) => tc,
  toChatUIMessage: (msg: unknown) => msg, toApiMessage: (msg: unknown) => msg,
  extractMessageText: (msg: { parts: { text?: string }[] }) => msg.parts.map(p => p.text || '').join(''),
}));
const userMessage = { id: 'user-1', role: 'user' as const, parts: [{ type: 'text' as const, text: 'create a card' }] };
const toolResponse = JSON.stringify({ content: 'write text', next: [{ mcp: 'canvas_apply_operations', args: { operations: [{ kind: 'create_text', x: 0, y: 0, text: 'card' }] } }] });
const doneResponse = JSON.stringify({ content: '已完成', next: [] });
beforeEach(() => {
  vi.clearAllMocks(); mocks.pending = []; mocks.sequence = 0;
  mocks.addMessage.mockReset().mockResolvedValue(undefined);
  mocks.execute.mockReset().mockReturnValue({ success: true, data: { operationId: 'run-a:0' } });
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: vi.fn(async (_name, _options, fn) => fn({ name: 'board' })) } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
async function setup() {
  const board = { id: 'A', children: [] as unknown[] };
  const props = { sessionId: 'session-a', creativeMode: true, canvasBoard: board, canvasBoardId: undefined as string | undefined };
  const onToolCalls = vi.fn();
  const hook = renderHook(options => useChatHandler({ ...options, canvasBoard: options.canvasBoard as unknown as DrawnixBoard, onToolCalls }), { initialProps: props });
  await waitFor(() => expect(hook.result.current.isLoading).toBe(false));
  let send: Promise<unknown>;
  async function start() { await act(async () => { send = hook.result.current.sendMessage(userMessage); }); }
  async function answer(index: number, raw = doneResponse, complete = true) {
    await waitFor(() => expect(mocks.pending[index]).toBeDefined());
    await act(async () => {
      const pending = mocks.pending[index];
      pending.callback({ type: 'content', content: raw });
      if (complete) { pending.callback({ type: 'done' }); pending.callback({ type: 'done' }); }
      pending.resolve();
    });
  }
  return { hook, props, board, onToolCalls, start, answer, sent: () => send! };
}
describe('director run ownership', () => {
  it('executes once after completion, sends actual receipt to the next turn, and stores plain text', async () => {
    const t = await setup(); await t.start(); await t.answer(0, toolResponse);
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mocks.pending).toHaveLength(2));
    expect(vi.mocked(chatService.sendChatMessage).mock.calls[1][1]).toContain('run-a:0');
    await t.answer(1); await t.sent();
    expect(t.hook.result.current.status).toBe('ready');
    expect(t.hook.result.current.messages.find(message => message.role === 'assistant')?.director).toMatchObject({state: 'completed', runId: 'run-a'});
    expect(t.onToolCalls).not.toHaveBeenCalled();
    expect(vi.mocked(chatStorageService.updateMessage).mock.calls.at(-1)?.[1].content).toContain('已完成');
    expect(vi.mocked(chatStorageService.updateMessage).mock.calls.at(-1)?.[1].content).not.toContain('[[WORKFLOW');
  });
  it.each(['board-object', 'board-id', 'same-object-id', 'session', 'mode', 'unmount'] as const)('rejects delayed writes after %s changes', async change => {
    const t = await setup(); await t.start();
    if (change === 'unmount') t.hook.unmount();
    else {
      if (change === 'same-object-id') t.board.id = 'B';
      t.hook.rerender({ ...t.props,
        ...(change === 'board-object' ? { canvasBoard: { id: 'B', children: [] } } : {}),
        ...(change === 'board-id' ? { canvasBoardId: 'B' } : {}),
        ...(change === 'session' ? { sessionId: 'session-b' } : {}),
        ...(change === 'mode' ? { creativeMode: false } : {}),
      });
    }
    await t.answer(0, toolResponse); await t.sent();
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it('stops only its own request and does not apply a delayed completion', async () => {
    const t = await setup(); await t.start();
    await act(async () => { await t.hook.result.current.stop(); });
    expect(mocks.pending[0].signal.aborted).toBe(true);
    expect(t.hook.result.current.messages.find(message => message.role === 'assistant')?.director).toMatchObject({state: 'stopped'});
    await t.answer(0, toolResponse); await t.sent();
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(chatService.stopGeneration).not.toHaveBeenCalled();
  });
  it('captures ownership before storage await and recovers after a storage rejection', async () => {
    const t = await setup();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.addMessage.mockRejectedValueOnce(new Error('storage unavailable'));
    await t.start(); await t.sent();
    expect(t.hook.result.current.status).toBe('error');
    await t.start(); await t.answer(0); await t.sent();
    expect(t.hook.result.current.status).toBe('ready');
  });
  it.each([['truncated', toolResponse, false], ['unknown tool', JSON.stringify({ content: 'x', next: [{ mcp: 'shell', args: {} }] }), true]] as const)('rejects %s without mutations', async (_name, raw, complete) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const t = await setup(); await t.start(); await t.answer(0, raw, complete); await t.sent();
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(t.hook.result.current.status).toBe('error');
  });
  it.each([['invalid JSON', '已完成', true], ['truncated stream', toolResponse, false]] as const)('preserves committed edits and reports partial progress after %s', async (_name, raw, complete) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const t = await setup(); await t.start(); await t.answer(0, toolResponse);
    await t.answer(1, raw, complete); await t.sent();
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    expect(chatService.sendChatMessage).toHaveBeenCalledTimes(2);
    const saved = JSON.stringify(mocks.updateMessage.mock.calls.at(-1));
    expect(saved).toContain('1 批编辑已应用');
    expect(saved).toContain('避免重复创建');
    expect(saved).not.toContain('正在规划');
    expect(t.hook.result.current.status).toBe('error');
  });
  it('refuses a second tab while its board lease is held', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(navigator.locks.request).mockImplementation(async (_name: string, _options: unknown, fn: (lock: null) => unknown) => fn(null));
    const t = await setup(); await t.start(); await t.sent();
    expect(chatService.sendChatMessage).not.toHaveBeenCalled();
    expect(t.hook.result.current.status).toBe('error');
  });
});

it('carries uploaded files from composer parts through the hook into provider requests', async () => {
  const t = await setup();
  const message = { ...userMessage, parts: [
    {type:'text' as const,text:'参考此图做海报'},
    {type:'data-file' as const,data:{filename:'reference.png',mediaType:'image/png',url:'https://example.test/reference.png'}},
  ]};
  let sent: Promise<unknown>;
  await act(async () => { sent = t.hook.result.current.sendMessage(message); });
  await waitFor(() => expect(mocks.pending).toHaveLength(1));
  expect(vi.mocked(chatService.sendChatMessage).mock.calls[0][2]).toEqual([expect.objectContaining({name:'reference.png',type:'image/png',data:'https://example.test/reference.png'})]);
  await t.answer(0); await sent!;
  expect(t.hook.result.current.status).toBe('ready');
});
