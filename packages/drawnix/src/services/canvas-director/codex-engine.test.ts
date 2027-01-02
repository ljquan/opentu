import { afterEach, describe, expect, it, vi } from 'vitest';
import { CodexBridgeClient } from './codex-engine';
import { DIRECTOR_TOOLS } from './runtime';
const compatible = {
  protocolVersion: 1,
  codexVersion: '0.180.0',
  capabilities: {
    tools: DIRECTOR_TOOLS,
    isolatedDynamicTools: true,
    receiptReplay: true,
  },
};
const makeRuntime = () => ({
  runId: 'run-a',
  boardId: 'board-a',
  setAttachments: vi.fn(),
  context: vi.fn(() => ({ boardId: 'board-a', elements: [] })),
  execute: vi.fn(() => ({ success: true, data: { operationId: 'call-a' } })),
});
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe('Codex bridge client', () => {
  it('pairs, ignores duplicate events and applies one complete canvas tool receipt', async () => {
    const queue = [
      json(compatible),
      json({ token: 'secret', protocolVersion: 1, codexVersion: '0.180.0' }),
      json({ runId: 'run-a' }),
      json({
        events: [
          {
            seq: 1,
            type: 'model',
            runId: 'run-a',
            model: 'fixture',
            provider: 'mock',
          },
          {
            seq: 2,
            type: 'tool',
            runId: 'run-a',
            callId: 'call-a',
            name: 'canvas_apply_operations',
            arguments: {
              operations: [{ kind: 'create_text', x: 1, y: 2, text: 'text' }],
            },
          },
          {
            seq: 2,
            type: 'tool',
            runId: 'run-a',
            callId: 'call-a',
            name: 'canvas_apply_operations',
            arguments: {
              operations: [{ kind: 'create_text', x: 1, y: 2, text: 'text' }],
            },
          },
        ],
        terminal: false,
      }),
      json({ accepted: true }),
      json({
        events: [
          { seq: 3, type: 'message', runId: 'run-a', text: '完成' },
          { seq: 4, type: 'done', runId: 'run-a', status: 'completed' },
        ],
        terminal: true,
      }),
      json({ cancelled: true }),
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => queue.shift()!)
    );
    const client = new CodexBridgeClient();
    await client.connect('pair');
    const runtime = makeRuntime();
    const progress: string[] = [];
    await expect(
      client.run({
        runtime: runtime as never,
        sessionId: 'session-a',
        history: [],
        prompt: 'create',
        signal: new AbortController().signal,
        model: null,
        onProgress: (x) => progress.push(x),
      })
    ).resolves.toContain('完成');
    expect(runtime.execute).toHaveBeenCalledTimes(1);
    expect(client.getSnapshot()).toMatchObject({
      connected: true,
      model: 'fixture',
      provider: 'mock',
    });
    expect(progress.at(-1)).toContain('✓ 应用画布编辑');
  });
  it.each([
    { runId: 'other', type: 'done', seq: 1, status: 'completed' },
    {
      runId: 'run-a',
      type: 'tool',
      seq: 1,
      name: 'shell',
      callId: 'x',
      arguments: {},
    },
    { runId: 'run-a', type: 'message', seq: 1, text: 'x'.repeat(8001) },
  ])('rejects unsafe or unowned events %#', async (event) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(json(compatible))
        .mockResolvedValueOnce(
          json({ token: 'secret', protocolVersion: 1, codexVersion: '0.180.0' })
        )
        .mockResolvedValueOnce(json({ runId: 'run-a' }))
        .mockResolvedValueOnce(json({ events: [event], terminal: false }))
        .mockResolvedValue(json({ cancelled: true }))
    );
    const client = new CodexBridgeClient();
    await client.connect('pair');
    const runtime = makeRuntime();
    await expect(
      client.run({
        runtime: runtime as never,
        history: [],
        prompt: 'create',
        signal: new AbortController().signal,
        model: null,
        onProgress: vi.fn(),
      })
    ).rejects.toThrow();
    expect(runtime.execute).not.toHaveBeenCalled();
  });
  it('cancels on caller abort and never applies later events', async () => {
    let resolve!: (response: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(json(compatible))
        .mockResolvedValueOnce(
          json({ token: 'secret', protocolVersion: 1, codexVersion: '0.180.0' })
        )
        .mockResolvedValueOnce(json({ runId: 'run-a' }))
        .mockImplementationOnce(
          () => new Promise<Response>((r) => (resolve = r))
        )
        .mockResolvedValue(json({ cancelled: true }))
    );
    const client = new CodexBridgeClient();
    await client.connect('pair');
    const abort = new AbortController();
    const runtime = makeRuntime();
    const run = client.run({
      runtime: runtime as never,
      history: [],
      prompt: 'create',
      signal: abort.signal,
      model: null,
      onProgress: vi.fn(),
    });
    await vi.waitFor(() => expect(resolve).toBeTypeOf('function'));
    abort.abort();
    resolve(
      json({
        events: [
          {
            seq: 1,
            type: 'tool',
            runId: 'run-a',
            callId: 'x',
            name: 'canvas_apply_operations',
            arguments: { operations: [] },
          },
        ],
        terminal: false,
      })
    );
    await expect(run).rejects.toThrow('停止');
    expect(runtime.execute).not.toHaveBeenCalled();
  });
  it('reports version mismatch before pairing', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          json({ protocolVersion: 1, codexVersion: '0.177.4' })
        )
    );
    const client = new CodexBridgeClient();
    await expect(client.connect('x')).rejects.toThrow('不兼容');
    expect(client.getSnapshot().connected).toBe(false);
  });
});

it('recovers missing start, event and receipt responses without replaying the edit', async () => {
  const client = new CodexBridgeClient();
  const runtime = makeRuntime();
  const dropped = new TypeError('offline');
  const send = vi
    .fn()
    .mockResolvedValueOnce(json(compatible))
    .mockResolvedValueOnce(json({ protocolVersion: 1, token: 'test' }))
    .mockRejectedValueOnce(dropped)
    .mockRejectedValueOnce(dropped)
    .mockResolvedValueOnce(
      json({
        events: [
          {
            seq: 1,
            runId: 'run-a',
            type: 'tool',
            name: 'canvas_apply_operations',
            callId: 'a',
            arguments: {},
          },
        ],
      })
    )
    .mockRejectedValueOnce(dropped)
    .mockResolvedValueOnce(json({ accepted: true }))
    .mockResolvedValueOnce(
      json({
        events: [{ seq: 2, runId: 'run-a', type: 'done', status: 'completed' }],
      })
    )
    .mockResolvedValueOnce(json({ cancelled: true }));
  vi.stubGlobal('fetch', send);
  await client.connect('test');
  await client.run({
    runtime: runtime as never,
    sessionId: 'session-a',
    history: [],
    prompt: 'x',
    signal: new AbortController().signal,
    onProgress: vi.fn(),
  });
  const calls = send.mock.calls;
  expect(calls.filter(([url]) => url.endsWith('/run'))).toHaveLength(1);
  expect(calls[3][0]).toBe(calls[4][0]);
  expect(calls[5][1].body).toBe(calls[6][1].body);
  expect(calls[7][0]).toContain('after=1');
  expect(runtime.execute).toHaveBeenCalledTimes(1);
  expect(client.getSnapshot().connected).toBe(true);
});

it.each([
  undefined,
  { ...compatible.capabilities, tools: ['shell'] },
  { ...compatible.capabilities, receiptReplay: false },
  { ...compatible.capabilities, isolatedDynamicTools: false },
])(
  'rejects incompatible capabilities before sending a pairing code %#',
  async (capabilities) => {
    const send = vi
      .fn()
      .mockResolvedValue(json({ ...compatible, capabilities }));
    vi.stubGlobal('fetch', send);
    await expect(new CodexBridgeClient().connect('test')).rejects.toThrow(
      '不兼容'
    );
    expect(send).toHaveBeenCalledTimes(1);
  }
);

describe('Codex reference image compatibility', () => {
  const image = {id:'ref',name:'ref.png',type:'image/png',size:3,isBlob:false,data:'data:image/png;base64,YWJj'};
  it('stops an image request on old helpers while keeping text compatibility', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json(compatible)).mockResolvedValueOnce(json({token:'secret',protocolVersion:1}));
    vi.stubGlobal('fetch',fetcher);
    const client = new CodexBridgeClient(); await client.connect('code');
    await expect(client.run({runtime:makeRuntime() as never,history:[],prompt:'reference',attachments:[image],signal:new AbortController().signal,onProgress:()=>undefined})).rejects.toThrow('尚不支持参考图片');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('sends images separately from the prompt to an image-capable helper', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(json({...compatible,capabilities:{...compatible.capabilities,imageInput:true}}))
      .mockResolvedValueOnce(json({token:'secret',protocolVersion:1}))
      .mockResolvedValueOnce(json({runId:'run-a'}))
      .mockResolvedValueOnce(json({events:[{seq:1,type:'done',runId:'run-a',status:'completed'}],terminal:true}))
      .mockResolvedValue(json({cancelled:true}));
    vi.stubGlobal('fetch',fetcher);
    const client = new CodexBridgeClient(); await client.connect('code');
    const runtime = makeRuntime();
    await client.run({runtime:runtime as never,history:[],prompt:'reference',attachments:[image],signal:new AbortController().signal,onProgress:()=>undefined});
    const request = JSON.parse(fetcher.mock.calls[2][1].body);
    expect(request.images).toEqual([image.data]);
    expect(request.prompt).not.toContain('base64');
    expect(runtime.setAttachments).toHaveBeenCalledWith([image]);
  });
});
