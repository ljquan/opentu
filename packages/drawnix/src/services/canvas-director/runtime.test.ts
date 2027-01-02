import {
  createTestingBoard,
  withHistory,
  Transforms,
  PlaitHistoryBoard,
} from '@plait/core';
import { describe, expect, it, vi } from 'vitest';
import {
  DIRECTOR_PROMPT,
  DIRECTOR_TOOLS,
  parseDirectorResponse,
  CanvasDirectorRuntime,
} from './runtime';
import type { PlaitBoard } from '@plait/core';

describe('director response boundary', () => {
  it('documents every supported operation kind in the shared prompt', () => {
    expect(DIRECTOR_TOOLS).toEqual([
      'canvas_read_context',
      'canvas_apply_operations',
      'canvas_arrange_elements',
      'canvas_focus_elements',
      'director_undo_operation',
    ]);
    const actions = Array.from(
      DIRECTOR_PROMPT.matchAll(/\{kind:"(\w+)"/g),
      (match) => match[1]
    );
    expect(actions).toEqual([
      'create_text',
      'create_draft',
      'update_text',
      'update_draft',
      'move',
      'delete',
      'resize',
      'connect',
      'disconnect',
      'reorder',
    ]);
  });
  it('accepts a single JSON fence, rejects extra content around fences and truncation', () => {
    const raw = JSON.stringify({ content: '已确认', next: [] });
    const fenced = '```json\n' + raw + '\n```';
    expect(parseDirectorResponse(fenced)).toEqual(JSON.parse(raw));
    for (const response of [
      fenced + '说明',
      '说明' + fenced,
      fenced + fenced,
      fenced.slice(0, -1),
      '```json\n' + raw.slice(0, -1) + '\n```',
    ]) {
      expect(() => parseDirectorResponse(response)).toThrow();
    }
  });
  it('accepts a short plain preamble with one full object and rejects ambiguous replies', () => {
    const preamble = '我会只新增两份草稿，随后读取画布确认总数。';
    const raw = JSON.stringify({
      content: '保存图片草稿',
      next: [{
        mcp: 'canvas_apply_operations',
        args: { operations: [{ kind: 'create_draft', generationType: 'image', prompt: '铅笔与白纸' }] },
      }],
    });
    for (const separator of ['', ' ', '\n', '\r\n  ']) {
      expect(parseDirectorResponse(preamble + separator + raw).next[0].name).toBe(
        'canvas_apply_operations'
      );
    }
    for (const response of [
      preamble + raw + '{"content":"操作失败","next":[]}',
      preamble + raw + '另一句说明',
      preamble + '\n' + raw + '\n' + raw,
      preamble + '\n' + raw.slice(0, -1),
      preamble + '\n另一句说明。\n' + raw,
      preamble + '\n\n' + raw,
      preamble + raw.slice(0, -1),
      preamble.repeat(12) + raw,
      '[不是回复对象]' + raw,
      'null ' + raw,
      '{损坏对象}' + raw,
    ]) {
      expect(() => parseDirectorResponse(response)).toThrow();
    }
  });
  it('accepts only complete, known, bounded operations', () => {
    expect(
      parseDirectorResponse(
        JSON.stringify({
          content: '草稿已建立',
          next: [
            {
              mcp: 'canvas_apply_operations',
              args: {
                operations: [
                  {
                    kind: 'create_draft',
                    x: 1,
                    y: 2,
                    generationType: 'image',
                    prompt: '产品图',
                  },
                ],
              },
            },
          ],
        })
      ).next[0].name
    ).toBe('canvas_apply_operations');

    for (const response of [
      '{"content":"half","next":[', // truncated
      JSON.stringify({ content: 'x', next: [{ mcp: 'shell', args: {} }] }),
      JSON.stringify({
        content: 'x',
        next: [{ mcp: 'canvas_apply_operations', args: {}, extra: true }],
      }),
      JSON.stringify({
        content: 'x',
        next: [
          { mcp: 'canvas_read_context', args: { query: 'x' } },
          { mcp: 'canvas_read_context', args: {} },
        ],
      }),
    ])
      expect(() => parseDirectorResponse(response)).toThrow();
  });

  it('validates an entire operation batch before the first canvas mutation', () => {
    const apply = vi.fn();
    const board = {
      children: [],
      history: { undos: [], redos: [] },
      apply,
    } as unknown as PlaitBoard;
    const runtime = new CanvasDirectorRuntime(
      board,
      'board-a',
      'run-a',
      () => true
    );
    const result = runtime.execute('request-a', {
      name: 'canvas_apply_operations',
      arguments: {
        operations: [
          { kind: 'create_text', x: 0, y: 0, text: 'safe draft' },
          {
            kind: 'create_draft',
            x: Number.NaN,
            y: 0,
            generationType: 'video',
            prompt: 'bad coordinate',
          },
        ],
      },
    });
    expect(result.success).toBe(false);
    expect(apply).not.toHaveBeenCalled();
    expect(board.children).toHaveLength(0);
  });

  it('rejects stale run writes and does not run the media submission tool', () => {
    const board = {
      children: [],
      history: { undos: [], redos: [] },
      apply: vi.fn(),
    } as unknown as PlaitBoard;
    let current = true;
    const runtime = new CanvasDirectorRuntime(
      board,
      'board-a',
      'run-a',
      () => current
    );
    const request = {
      name: 'canvas_read_context' as const,
      arguments: {},
    };
    expect(runtime.execute('request-a', request).success).toBe(true);
    current = false;
    expect(() => runtime.execute('request-b', request)).toThrow('创作已停止');
    expect(() =>
      parseDirectorResponse(
        JSON.stringify({
          content: 'run paid generation',
          next: [{ mcp: 'generate_video', args: { prompt: 'unexpected' } }],
        })
      )
    ).toThrow('不支持的画布工具');
  });
});

function scene() {
  const board = createTestingBoard([withHistory], []);
  const runtime = new CanvasDirectorRuntime(
    board,
    'board-a',
    'run-a',
    () => true
  );
  const apply = (request: string, operations: unknown[]) =>
    runtime.execute(request, {
      name: 'canvas_apply_operations',
      arguments: { operations },
    });
  const create = (value: string) => ({
    kind: 'create_text',
    x: 10,
    y: 20,
    text: value,
  });
  return { board, runtime, apply, create };
}
describe('native canvas transactions', () => {
  it('creates a batch as one undo, redoes it, and reuses the same receipt', async () => {
    const { board, apply, create } = scene();
    const receipt = apply('create', [create('one'), create('two')]);
    expect(receipt.success).toBe(true);
    expect(board.children).toHaveLength(2);
    expect(board.history.undos).toHaveLength(1);
    expect(apply('create', [create('one'), create('two')])).toBe(receipt);
    expect(() => apply('create', [create('different')])).toThrow('内容不一致');
    await Promise.resolve();
    board.undo();
    expect(board.children).toHaveLength(0);
    await Promise.resolve();
    board.redo();
    expect(board.children).toHaveLength(2);
  });
  it('detects manual changes before updating and does not undo later edits', async () => {
    const { board, runtime, apply, create } = scene();
    apply('create', [create('one')]);
    await Promise.resolve();
    const read = runtime.context().elements[0];
    Transforms.setNode(board, { name: 'manual' }, [0]);
    await Promise.resolve();
    expect(
      apply('update', [
        {
          kind: 'update_text',
          id: read.id,
          expectedVersion: read.version,
          text: 'overwrite',
        },
      ]).success
    ).toBe(false);
    expect(
      runtime.execute('undo', {
        name: 'director_undo_operation',
        arguments: { operationId: 'create' },
      }).success
    ).toBe(false);
    expect(board.children[0].name).toBe('manual');
  });
  it('updates a freshly read node and can undo just that update', async () => {
    const { board, runtime, apply, create } = scene();
    apply('create', [create('original')]);
    await Promise.resolve();
    const read = runtime.context().elements[0];
    expect(
      apply('update', [
        {
          kind: 'update_text',
          id: read.id,
          expectedVersion: read.version,
          text: 'new',
        },
      ]).success
    ).toBe(true);
    expect(JSON.stringify(board.children[0].text)).toContain('new');
    await Promise.resolve();
    expect(
      runtime.execute('undo', {
        name: 'director_undo_operation',
        arguments: { operationId: 'update' },
      }).success
    ).toBe(true);
    expect(JSON.stringify(board.children[0].text)).toContain('original');
  });
  it.each(['before', 'after'] as const)(
    'restores children, history, redo, paths and merge flags on a failure %s apply',
    async (when) => {
      const { board, apply, create } = scene();
      apply('earlier', [create('redo-me')]);
      await Promise.resolve();
      board.undo();
      await Promise.resolve();
      const original = {
        children: board.children,
        undos: board.history.undos.slice(),
        redos: board.history.redos.slice(),
        merging: PlaitHistoryBoard.isMerging(board),
      };
      const ref = board.pathRef([0]);
      const path = ref.current?.slice();
      const nativeApply = board.apply;
      let count = 0;
      board.apply = (op) => {
        if (++count === 2 && when === 'before')
          throw new Error('injected plugin failure');
        nativeApply(op);
        if (count === 2 && when === 'after')
          throw new Error('injected plugin failure');
      };
      expect(apply('failed', [create('one'), create('two')]).success).toBe(
        false
      );
      expect(board.children).toBe(original.children);
      expect(board.history.undos).toEqual(original.undos);
      expect(board.history.redos).toEqual(original.redos);
      expect(ref.current).toEqual(path);
      expect(PlaitHistoryBoard.isMerging(board)).toBe(original.merging);
      board.apply = nativeApply;
      await Promise.resolve();
      board.redo();
      expect(JSON.stringify(board.children)).toContain('redo-me');
    }
  );
  it('validates references and rejects readonly edits and oversized batches', () => {
    const { board, apply, create } = scene();
    expect(
      apply('bad-ref', [
        create('safe'),
        {
          kind: 'create_draft',
          x: 1,
          y: 2,
          generationType: 'image',
          prompt: 'image',
          referenceIds: ['deleted'],
        },
      ]).success
    ).toBe(false);
    expect(board.children).toHaveLength(0);
    expect(
      apply(
        'too-many',
        Array.from({ length: 17 }, () => create('text'))
      ).success
    ).toBe(false);
    board.options.readonly = true;
    expect(apply('readonly', [create('text')]).success).toBe(false);
    expect(board.children).toHaveLength(0);
  });
  it('arranges read targets as one version-checked undoable grid while preserving size', async () => {
    const board = createTestingBoard([withHistory], [
      {
        id: 'a',
        type: 'geometry',
        shape: 'rectangle',
        points: [
          [10, 20],
          [110, 70],
        ],
      },
      {
        id: 'b',
        type: 'geometry',
        shape: 'rectangle',
        points: [
          [200, 300],
          [260, 340],
        ],
      },
      {
        id: 'c',
        type: 'image',
        points: [
          [0, 0],
          [40, 30],
        ],
        url: 'https://example.test/c.png',
      },
    ] as any);
    const runtime = new CanvasDirectorRuntime(
      board,
      'board-a',
      'run-a',
      () => true
    );
    const versions = Object.fromEntries(
      runtime.context().elements.map((item) => [item.id, item.version])
    );
    const result = runtime.execute('arrange', {
      name: 'canvas_arrange_elements',
      arguments: {
        ids: ['a', 'b', 'c'],
        expectedVersions: versions,
        x: 100,
        y: 200,
        columns: 2,
        gapX: 20,
        gapY: 10,
      },
    });
    expect(result.success).toBe(true);
    expect(board.children.map((element) => element.points)).toEqual([
      [
        [100, 200],
        [200, 250],
      ],
      [
        [220, 200],
        [280, 240],
      ],
      [
        [100, 260],
        [140, 290],
      ],
    ]);
    expect(board.history.undos).toHaveLength(1);
    await Promise.resolve();
    expect(
      runtime.execute('undo-arrange', {
        name: 'director_undo_operation',
        arguments: { operationId: 'arrange' },
      }).success
    ).toBe(true);
    expect(board.children.map((element) => element.points)).toEqual([
      [
        [10, 20],
        [110, 70],
      ],
      [
        [200, 300],
        [260, 340],
      ],
      [
        [0, 0],
        [40, 30],
      ],
    ]);
  });
  it('rejects stale or unsupported grid targets before changing any element', () => {
    const board = createTestingBoard([withHistory], [
      {
        id: 'a',
        type: 'geometry',
        shape: 'rectangle',
        points: [
          [10, 20],
          [110, 70],
        ],
      },
      {
        id: 'b',
        type: 'line',
        points: [
          [0, 0],
          [20, 20],
        ],
      },
    ] as any);
    const runtime = new CanvasDirectorRuntime(
      board,
      'board-a',
      'run-a',
      () => true
    );
    const versions = Object.fromEntries(
      runtime.context().elements.map((item) => [item.id, item.version])
    );
    const result = runtime.execute('arrange-invalid', {
      name: 'canvas_arrange_elements',
      arguments: {
        ids: ['a', 'b'],
        expectedVersions: versions,
        x: 100,
        y: 200,
      },
    });
    expect(result.success).toBe(false);
    expect(board.children[0].points).toEqual([
      [10, 20],
      [110, 70],
    ]);
    expect(board.history.undos).toHaveLength(0);
  });
});

function layers(extra: Record<string, unknown>[] = []) {
  const board = createTestingBoard([withHistory], [
    ...['a', 'b', 'c', 'd', 'e'].map((id, i) => ({
      id,
      type: 'geometry',
      shape: 'text',
      points: [
        [i * 200, 0],
        [i * 200 + 120, 60],
      ],
    })),
    ...extra,
  ] as any);
  const runtime = new CanvasDirectorRuntime(board, 'board', 'run', () => true);
  const versions = () =>
    Object.fromEntries(
      runtime.context().elements.map((el) => [el.id, el.version])
    );
  const v = versions();
  const apply = (id: string, ...operations: unknown[]) =>
    runtime.execute(id, {
      name: 'canvas_apply_operations',
      arguments: { operations },
    });
  const order = () => board.children.map((el) => el.id).join('');
  const reorder = (position: string, selected: string, anchorId?: string) => ({
    kind: 'reorder',
    position,
    ids: [...selected],
    expectedVersions: Object.fromEntries(
      [...selected].map((id) => [id, v[id]])
    ),
    ...(anchorId ? { anchorId, anchorVersion: v[anchorId] } : {}),
  });
  return { board, runtime, versions, v, apply, order, reorder };
}

describe('director layer ordering', () => {
  it.each([
    ['front', 'cb', 'adebc'],
    ['back', 'cd', 'cdabe'],
    ['forward', 'bc', 'adbce'],
    ['backward', 'cd', 'acdbe'],
    ['forward', 'bd', 'acbed'],
    ['backward', 'bd', 'badce'],
    ['before', 'ce', 'acebd', 'b'],
    ['after', 'ad', 'bcade', 'c'],
  ])(
    'moves %s %s as one reversible batch',
    async (position, selected, expected, anchor) => {
      const { board, apply, order, reorder } = layers();
      const receipt = apply('layers', reorder(position, selected, anchor));
      expect(receipt.success, receipt.error).toBe(true);
      expect(order()).toBe(expected);
      expect(board.history.undos).toHaveLength(1);
      await Promise.resolve();
      board.undo();
      expect(order()).toBe('abcde');
      await Promise.resolve();
      board.redo();
      expect(order()).toBe(expected);
    }
  );
});

const imageNode = {
  id: 'photo',
  type: 'image',
  url: 'https://example.test/photo.png',
  points: [
    [0, 200],
    [150, 300],
  ],
};
const draftData = {
  version: 1,
  generationType: 'image',
  count: 1,
  params: {},
  prompt: 'draft',
  references: [],
};
const draftNode = {
  id: 'draft',
  type: 'geometry',
  shape: 'roundRectangle',
  generationNode: draftData,
  points: [
    [200, 200],
    [544, 424],
  ],
};
const connection = (v: Record<string, number>, a = 'a', b = 'b') => ({
  kind: 'connect',
  sourceId: a,
  sourceVersion: v[a],
  targetId: b,
  targetVersion: v[b],
});
const edit = (v: Record<string, number>, kind: string, id: string) => ({
  kind,
  id,
  expectedVersion: v[id],
});

describe('safe canvas node operations', () => {
  it.each(['image', 'video'])('reads and searches the %s prompt despite empty Plait text', (generationType) => {
    const { runtime } = layers([{
      ...draftNode,
      text: { children: [{ text: '' }] },
      generationNode: { ...draftData, generationType, prompt: '晨光下的工作台' },
    }]);
    const expected = { id: 'draft', type: `${generationType}_draft`, text: '晨光下的工作台' };
    expect(runtime.context({ ids: ['draft'] }).elements).toMatchObject([expected]);
    expect(runtime.execute('search', {
      name: 'canvas_read_context', arguments: { query: '工作台' },
    })).toMatchObject({ success: true, data: { total: 1, elements: [expected] } });
  });

  it('resizes all supported types and deletes in one idempotent batch with one undo', async () => {
    const { board, runtime, apply, v } = layers([imageNode, draftNode]);
    const original = structuredClone(board.children);
    const operations = ['a', 'photo', 'draft'].map((id) => ({
      ...edit(v, 'resize', id),
      width: 350,
      height: 230,
    }));
    const remove = edit(v, 'delete', 'b');
    const result = apply('commit', ...operations, remove);
    expect(result).toMatchObject({
      success: true,
      data: { removedIds: ['b'], mediaSubmitted: false },
    });
    expect(apply('commit', ...operations, remove)).toBe(result);
    expect(runtime.historySteps()[0].elementIds).toEqual([
      'a',
      'photo',
      'draft',
      'b',
    ]);
    expect(board.children[0].points).toEqual([
      [0, 0],
      [350, 230],
    ]);
    expect(board.children.at(-2)?.points).toEqual([
      [0, 200],
      [350, 430],
    ]);
    expect(board.children.at(-1)?.points).toEqual([
      [200, 200],
      [550, 430],
    ]);
    expect(board.children.at(-1)?.generationNode).toEqual(draftData);
    expect(board.history.undos).toHaveLength(1);
    await Promise.resolve();
    expect(
      runtime.execute('undo', {
        name: 'director_undo_operation',
        arguments: { operationId: 'commit' },
      }).success
    ).toBe(true);
    expect(board.children).toEqual(original);
  });
  it('keeps plain lines backward compatible and rejects unsupported arrow styles atomically', () => {
    const { board, apply, v, runtime } = layers([imageNode]);
    const link = connection(v);
    const count = board.children.length;
    expect(
      apply('invalid', link, {
        ...connection(v, 'a', 'photo'),
        marker: 'triangle',
      }).success
    ).toBe(false);
    expect(board.children).toHaveLength(count);
    expect(
      apply('arrow', { ...link, marker: 'arrow' }, connection(v, 'a', 'photo'))
        .success
    ).toBe(true);
    expect(board.children.at(-2)).toMatchObject({
      source: { marker: 'none' },
      target: { marker: 'arrow' },
    });
    expect(
      runtime
        .context()
        .elements.slice(-2)
        .map((el) => el.marker)
    ).toEqual(['arrow', 'none']);
  });
  it('connects facing sides, reports endpoints and only disconnects ordinary lines', async () => {
    const { board, runtime, apply, v, versions } = layers([imageNode]);
    const receipt = apply('edges', connection(v), connection(v, 'a', 'photo'));
    expect(receipt).toMatchObject({
      success: true,
      data: { mediaSubmitted: false },
    });
    const [horizontal, vertical] = runtime.context().elements.slice(-2);
    expect(horizontal).toMatchObject({
      edgeKind: 'ordinary',
      sourceId: 'a',
      targetId: 'b',
      points: [
        [120, 30],
        [200, 30],
      ],
    });
    expect(vertical).toMatchObject({
      edgeKind: 'ordinary',
      sourceId: 'a',
      targetId: 'photo',
      points: [
        [60, 60],
        [75, 200],
      ],
    });
    expect(apply('duplicate', connection(v, 'b', 'a')).success).toBe(false);
    expect(apply('protected', edit(v, 'delete', 'a')).success).toBe(false);
    expect(
      apply('stale', {
        kind: 'disconnect',
        id: horizontal.id,
        expectedVersion: -1,
      }).success
    ).toBe(false);
    await Promise.resolve();
    expect(
      apply('unlink', edit(versions(), 'disconnect', horizontal.id)).success
    ).toBe(true);
    expect(board.children.some((el) => el.id === horizontal.id)).toBe(false);
    await Promise.resolve();
    board.undo();
    expect(board.children.at(-2)?.id).toBe(horizontal.id);
  });
  it.each([
    { locked: true },
    { groupId: 'g' },
    { frameId: 'frame' },
    { boundElements: [{ id: 'edge' }] },
    { shape: 'ellipse', generationNode: undefined },
    { angle: 30 },
    { type: 'workzone' },
    { type: 'generation-anchor' },
    { type: 'image', isVideo: true },
    { type: 'image', isAudio: true },
    {
      points: [
        [0, 0],
        [0, 0],
      ],
    },
    {
      points: [
        [0, 0],
        [1, NaN],
      ],
    },
  ])(
    'rejects unsupported target %j before touching any other element',
    (patch) => {
      const { board, apply, versions } = layers([{ ...draftNode, ...patch }]);
      const v = versions();
      const original = board.children;
      for (const kind of ['resize', 'delete']) {
        const op = {
          ...edit(v, kind, 'draft'),
          ...(kind === 'resize' ? { width: 400, height: 300 } : {}),
        };
        expect(apply(kind, edit(v, 'delete', 'a'), op).success).toBe(false);
      }
      expect(board.children).toBe(original);
      expect(board.history.undos).toHaveLength(0);
    }
  );
  it.each([
    { aiMaskTargetId: 'photo' },
    { source: { boundId: 'photo' } },
    { target: { boundId: 'photo' } },
    { canvasAssociation: { sourceElementId: 'photo' } },
    { canvasAssociation: { resultElementId: 'photo' } },
    { generationNode: { references: [{ sourceElementId: 'photo' }] } },
    {
      generationOrigin: {
        draft: {
          generationNode: { references: [{ sourceElementId: 'photo' }] },
        },
      },
    },
    { type: 'workzone', generationNodeId: 'photo' },
  ])('protects references or tasks %j', (related) => {
    const { apply, v, board } = layers([
      imageNode,
      { id: 'link', type: 'arrow-line', ...related },
    ]);
    expect(apply('delete', edit(v, 'delete', 'photo')).success).toBe(false);
    expect(board.history.undos).toHaveLength(0);
  });
  it.each([
    { generationInput: { version: 1 } },
    { generationInput: { version: 2 } },
    { canvasAssociation: { version: 1 } },
  ])('rejects both deletion paths for derived line %j', (patch) => {
    const { apply, v, board } = layers([
      { id: 'link', type: 'arrow-line', source: {}, target: {}, ...patch },
    ]);
    for (const kind of ['delete', 'disconnect'])
      expect(apply(kind, edit(v, kind, 'link')).success).toBe(false);
    expect(board.history.undos).toHaveLength(0);
  });
  it('rejects invalid bounds, changed targets, stale anchors, extra fields, and cross-operation conflicts', () => {
    const { board, v, apply, reorder } = layers([
      imageNode,
      draftNode,
      {
        ...imageNode,
        id: 'limit',
        points: [
          [99990, 20],
          [99999, 60],
        ],
      },
    ]);
    const del = edit(v, 'delete', 'a');
    const invalid = [
      [connection(v), connection(v, 'b', 'a')],
      [connection(v), del],
      [del, del],
      [connection(v, 'a', 'a')],
      [{ ...connection(v), sourceVersion: 0 }],
      [{ ...connection(v), targetVersion: null }],
      [{ ...del, expectedVersion: 0 }],
      [{ ...del, force: true }],
      [{ ...reorder('before', 'a', 'b'), anchorVersion: 0 }],
      [reorder('front', 'a'), del],
      [reorder('front', 'aa')],
      [reorder('back', 'a')],
      [{ ...edit(v, 'resize', 'limit'), width: 100, height: 100 }],
      [{ ...edit(v, 'resize', 'draft'), width: 100, height: 100 }],
      ...[-1, 0, 39, 4097, Infinity, NaN].map((width) => [
        { ...edit(v, 'resize', 'a'), width, height: 100 },
      ]),
      [
        edit(v, 'delete', 'photo'),
        { ...edit(v, 'update_draft', 'draft'), referenceIds: ['photo'] },
      ],
    ];
    const original = board.children;
    invalid.forEach((ops, i) =>
      expect(apply('bad' + i, ...ops).success, JSON.stringify(ops)).toBe(false)
    );
    expect(board.children).toBe(original);
    expect(board.history.undos).toHaveLength(0);
    Transforms.setNode(board, { name: 'manual' }, [0]);
    for (const op of [
      del,
      connection(v),
      reorder('front', 'a'),
      { ...edit(v, 'resize', 'a'), width: 200, height: 200 },
    ])
      expect(apply('stale' + op.kind, op).success).toBe(false);
  });
  it('restores removed refs, operations and history when a plugin throws mid-reorder', () => {
    const { board, apply, reorder } = layers();
    const original = board.children;
    const ref = board.pathRef([0]);
    const native = board.apply;
    board.apply = (operation) => {
      native(operation);
      if (operation.type === 'insert_node') throw new Error('failed insert');
    };
    expect(apply('reorder', reorder('front', 'ab')).success).toBe(false);
    expect(board.children).toBe(original);
    expect(ref.current).toEqual([0]);
    expect(board.pathRefs().has(ref)).toBe(true);
    expect(board.history.undos).toHaveLength(0);
    expect(board.operations).toHaveLength(0);
  });
  it('invalidates earlier element versions after layer order changes', () => {
    const { runtime, board, apply, reorder } = layers();
    const previous = runtime.context({ ids: ['a', 'b'] }).elements;
    expect(apply('order', reorder('front', 'a')).success).toBe(true);
    for (const { id, version } of previous) {
      expect(
        apply('stale-' + id, {
          kind: 'resize',
          id,
          expectedVersion: version,
          width: 200,
          height: 100,
        })
      ).toMatchObject({
        success: false,
        error: expect.stringContaining('元素已变化或未读取'),
      });
    }
    expect(board.history.undos).toHaveLength(1);
  });
  it('never uses earlier history for no-op reorder and supports undo after deleting the last node', async () => {
    const { runtime, create, apply, board } = scene();
    apply('created', [create('only')]);
    await Promise.resolve();
    const [{ id, version }] = runtime.context().elements;
    expect(
      apply('noop', [
        {
          kind: 'reorder',
          ids: [id],
          expectedVersions: { [id]: version },
          position: 'front',
        },
      ]).success
    ).toBe(false);
    expect(
      runtime.execute('wrong', {
        name: 'director_undo_operation',
        arguments: { operationId: 'noop' },
      }).success
    ).toBe(false);
    expect(
      apply('deleted', [{ kind: 'delete', id, expectedVersion: version }])
        .success
    ).toBe(true);
    expect(board.children).toHaveLength(0);
    await Promise.resolve();
    expect(
      runtime.execute('restore', {
        name: 'director_undo_operation',
        arguments: { operationId: 'deleted' },
      }).success
    ).toBe(true);
    expect(board.children[0].id).toBe(id);
  });
});

it('creates persistent draft references with native undo and no fake canvas element IDs', async () => {
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ measureText: () => ({width: 0, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 0}) } as never);
  try {
  const { board, runtime, apply } = scene();
  runtime.setAttachments([{ id:'upload',name:'ref.png',type:'image/png',size:3,data:'data:image/png;base64,YWJj',isBlob:false }]);
  const context = runtime.context();
  expect(context.attachedImages).toEqual([{id:'attachment:run-a:1',name:'ref.png'}]);
  expect(JSON.stringify(context)).not.toContain('base64');
  const receipt = apply('draft', [{kind:'create_draft',x:0,y:0,generationType:'image',prompt:'poster',referenceIds:[context.attachedImages[0].id]}]);
  expect(receipt.error).toBeUndefined();
  expect(receipt.success).toBe(true);
  const reference = board.children[0].generationNode.references[0];
  expect(reference).toMatchObject({role:'reference',url:'data:image/png;base64,YWJj',name:'ref.png'});
  expect(reference.sourceElementId).toBeUndefined();
  await Promise.resolve(); board.undo();
  expect(board.children).toHaveLength(0);
  await Promise.resolve(); board.redo();
  expect(board.children[0].generationNode.references[0]).toEqual(reference);
  } finally { canvas.mockRestore(); }
});
