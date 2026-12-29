import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RectangleClient, type PlaitBoard } from '@plait/core';
import {
  executeCanvasInsertion,
  insertAIFlow,
  insertImageGroup,
} from './canvas-insertion';

const mocks = vi.hoisted(() => ({
  insertImageFromUrl: vi.fn(),
  insertImageNodeAtPoint: vi.fn(),
  insertVideoFromUrl: vi.fn(),
  insertAudioFromUrl: vi.fn(),
  insertCardsToCanvas: vi.fn(),
  parseMarkdownToCards: vi.fn(),
  insertText: vi.fn(),
  insertImage: vi.fn(),
  loadImage: vi.fn(),
  buildImage: vi.fn(),
  canvasBoard: null as PlaitBoard | null,
  canvasBinding: null as { board: PlaitBoard; boardId: string } | null,
}));

vi.mock('@plait/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@plait/core')>();
  return {
    ...actual,
    Transforms: {
      ...actual.Transforms,
      setNode: vi.fn(
        (board: any, patch: Record<string, unknown>, path: number[]) => {
          Object.assign(board.children[path[0]], patch);
        }
      ),
    },
  };
});

vi.mock('@plait/draw', () => ({
  DrawTransforms: {
    insertText: mocks.insertText,
    insertImage: mocks.insertImage,
  },
}));

vi.mock('../../data/image', () => ({
  insertImageFromUrl: mocks.insertImageFromUrl,
  insertImageNodeAtPoint: mocks.insertImageNodeAtPoint,
  loadImageElementForCanvas: mocks.loadImage,
  buildImage: mocks.buildImage,
}));

vi.mock('../../plugins/canvas-association', () => ({
  isCanvasAssociationLine: () => false,
}));

vi.mock('../../data/video', () => ({
  insertVideoFromUrl: mocks.insertVideoFromUrl,
}));

vi.mock('../../data/audio', () => ({
  insertAudioFromUrl: mocks.insertAudioFromUrl,
  resolveAudioCardDimensions: vi.fn(() => ({ width: 340, height: 128 })),
}));

vi.mock('../../utils/insert-cards', () => ({
  insertCardsToCanvas: mocks.insertCardsToCanvas,
}));

vi.mock('../../utils/markdown-to-cards', () => ({
  parseMarkdownToCards: mocks.parseMarkdownToCards,
}));

vi.mock('../../utils/selection-utils', () => ({
  scrollToPointIfNeeded: vi.fn(),
}));

vi.mock('../../utils/canvas-insertion-layout', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../utils/canvas-insertion-layout')>(),
  CANVAS_INSERTION_LAYOUT: {
    DEFAULT_VERTICAL_GAP: 50,
    DEFAULT_HORIZONTAL_GAP: 20,
    DEFAULT_POINT: [100, 100],
    MEDIA_DEFAULT_SIZE: 400,
    MEDIA_MAX_SIZE: 600,
  },
  createBatchInsertionFlowState: vi.fn(() => ({
    startX: 100,
    startY: 100,
    rowRightLimit: 2000,
    bounds: null,
  })),
  estimateCanvasTextSize: vi.fn(() => ({ width: 200, height: 80 })),
  getBatchInsertionFlowCenter: vi.fn(() => [100, 100]),
  getBottomMostInsertionPoint: vi.fn(() => [100, 100]),
  getInsertionPointFromSavedSelection: vi.fn(() => [100, 100]),
  getViewportAwareCardWidth: vi.fn(() => 320),
  getViewportCanvasMetrics: vi.fn(() => ({
    width: 2000,
    height: 1200,
    zoom: 1,
  })),
  logCanvasInsertionDebug: vi.fn(),
  precalculateGroupedGridLayout: vi.fn((startPoint, items) => ({
    positions: items.map((_: unknown, index: number) => [
      startPoint[0] + index * 400,
      startPoint[1],
    ]),
    bounds: null,
  })),
}));

vi.mock('../../utils/frame-insertion-utils', () => ({
  getSelectedInsertionFrame: vi.fn(() => null),
  insertMediaIntoSelectedFrame: vi.fn(() => Promise.resolve(undefined)),
}));

vi.mock('../../utils/svg-utils', () => ({
  normalizeSvg: vi.fn((value: string) => value),
  parseSvgDimensions: vi.fn(() => ({ width: 100, height: 100 })),
  svgToDataUrl: vi.fn(() => 'data:image/svg+xml,test'),
}));

vi.mock('./canvas-board-ref', () => ({
  getCanvasBoard: vi.fn(() => mocks.canvasBoard),
  getCanvasBoardBinding: vi.fn(() => mocks.canvasBinding),
  setCanvasBoard: vi.fn(),
}));

function createBoard(): PlaitBoard {
  return { children: [] } as unknown as PlaitBoard;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('canvas insertion service metadata binding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.canvasBoard = null;
    mocks.canvasBinding = null;
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((callback: FrameRequestCallback) => {
        callback(0);
        return 0;
      })
    );
    mocks.parseMarkdownToCards.mockReturnValue(null);
    mocks.insertText.mockImplementation((board: any) => {
      board.children.push({
        id: `text-${board.children.length}`,
        type: 'text',
      });
    });
    mocks.insertImage.mockImplementation((board: any) => {
      board.children.push({
        id: `image-${board.children.length}`,
        type: 'image',
      });
    });
    mocks.insertImageNodeAtPoint.mockImplementation(
      (board: any, imageItem: any, point: [number, number]) => {
        const element = {
          id: `image-${board.children.length}`,
          type: 'image',
          points: [
            point,
            [point[0] + imageItem.width, point[1] + imageItem.height],
          ],
          url: imageItem.url,
        };
        board.children.push(element);
        return element;
      }
    );
  });

  it('inserts a GIF above its own sheet in adjacent task columns with actual aspect ratios and original cache order', async () => {
    const board = createBoard();
    board.getRectangle = element => RectangleClient.getRectangleByPoints(element.points);
    board.children = [{ id: 'own-anchor', type: 'generation-anchor', points: [[100, 100], [500, 700]] }];
    const urls = ['sheet-a.png', 'animation-a.gif', 'animation-b.gif', 'sheet-b.png'];
    const sizes = [{ width: 400, height: 500 }, { width: 400, height: 200 }, { width: 300, height: 600 }, { width: 400, height: 300 }];
    mocks.loadImage.mockImplementation(async url => ({ url }));
    mocks.buildImage.mockImplementation(image => sizes[urls.indexOf(image.url)]);
    mocks.insertImageFromUrl.mockImplementation(async (target, url, point, _drop, dimensions) =>
      mocks.insertImageNodeAtPoint(target, { url, ...dimensions }, point).id
    );
    const result = await executeCanvasInsertion({
      board, startPoint: [100, 100], imageLayout: 'task-columns',
      items: urls.map((content, index) => ({
        type: 'image', content, groupId: index < 2 ? 'a' : 'b',
        columnOrder: content.endsWith('.gif') ? 0 : 1,
        dimensions: { width: 512, height: 512 },
        metadata: { generationTaskId: index < 2 ? 'a' : 'b', generationAnchorId: 'own-anchor' },
      })),
    });
    expect(result.success).toBe(true);
    const data = result.data as { items: Array<{ point: number[]; size: unknown }> };
    expect(data.items.map(item => item.point)).toEqual([[100, 350], [100, 100], [520, 100], [520, 750]]);
    expect(data.items.map(item => item.size)).toEqual(sizes);
    expect(board.children.slice(1).map(element => element.url)).toEqual(urls);
    expect(board.children.slice(1).map(element => element.generationTaskId)).toEqual(['a', 'a', 'b', 'b']);
  });

  it('keeps the whole task column clear of obstacles and commits nothing when an output cannot load', async () => {
    const board = createBoard();
    board.getRectangle = element => RectangleClient.getRectangleByPoints(element.points);
    const obstacle = { id: 'existing', type: 'image', points: [[100, 300], [500, 600]] };
    board.children = [obstacle];
    mocks.loadImage.mockResolvedValue({});
    mocks.buildImage.mockReturnValue({ width: 400, height: 200 });
    mocks.insertImageFromUrl.mockImplementation(async (target, url, point, _drop, dimensions) =>
      mocks.insertImageNodeAtPoint(target, { url, ...dimensions }, point).id
    );
    const items = ['a.gif', 'a.png'].map(content => ({ type: 'image' as const, content, groupId: 'a' }));
    const result = await executeCanvasInsertion({ board, startPoint: [100, 100], items, imageLayout: 'task-columns' });
    expect(result.success).toBe(true);
    expect((result.data as { items: Array<{ point: number[] }> }).items[0].point[1]).toBeGreaterThanOrEqual(640);
    const before = [...board.children];
    mocks.loadImage.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('source sheet unavailable'));
    const failed = await executeCanvasInsertion({ board, startPoint: [100, 100], items, imageLayout: 'task-columns' });
    expect(failed.success).toBe(false);
    expect(board.children).toEqual(before);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not insert text when the caller is already aborted', async () => {
    const board = createBoard();
    const controller = new AbortController();
    controller.abort();
    const result = await executeCanvasInsertion({
      board, signal: controller.signal,
      items: [{ type: 'text', content: 'must not appear' }],
      startPoint: [100, 100],
    });
    expect(result.success).toBe(false);
    expect(mocks.insertText).not.toHaveBeenCalled();
    expect(board.children).toEqual([]);
  });

  it('keeps the generated-result board guard when a caller also supplies a signal', async () => {
    const board = createBoard();
    mocks.canvasBinding = { board, boardId: 'first' };
    const load = deferred<void>();
    mocks.insertImageFromUrl.mockImplementationOnce(async (stagingBoard: PlaitBoard) => {
      await load.promise;
      stagingBoard.children.push({ id: 'late-result', type: 'image' });
      return 'late-result';
    });
    const pending = executeCanvasInsertion({
      board, signal: new AbortController().signal, imageInsertionPolicy: 'generated-result',
      startPoint: [100, 100],
      items: ['first.png', 'second.png'].map(content => ({
        type: 'image' as const, content, dimensions: { width: 100, height: 100 },
      })),
    });
    await vi.waitFor(() => expect(mocks.insertImageFromUrl).toHaveBeenCalled());
    mocks.canvasBinding = { board, boardId: 'second' };
    load.resolve();
    await expect(pending).resolves.toMatchObject({ success: false });
    expect(board.children).toEqual([]);
  });

  it('places local outputs around images and active task cards without moving existing content', async () => {
    const board = createBoard();
    board.getRectangle = (element) =>
      RectangleClient.getRectangleByPoints(element.points);
    board.children = [
      {
        id: 'source',
        type: 'image',
        points: [
          [0, 0],
          [400, 224],
        ],
      },
      {
        id: 'vase',
        type: 'image',
        points: [
          [0, 264],
          [330, 850],
        ],
      },
      {
        id: 'right-image',
        type: 'image',
        points: [
          [520, 0],
          [720, 300],
        ],
      },
      {
        id: 'pending',
        type: 'generation-anchor',
        points: [
          [520, 340],
          [688, 412],
        ],
        reservedInsertSize: { width: 400, height: 500 },
      },
      {
        id: 'active-task',
        type: 'workzone',
        points: [
          [520, 880],
          [920, 1080],
        ],
        zoom: 1,
        workflow: { status: 'running' },
      },
    ];
    const originals = structuredClone(board.children);
    mocks.insertImageFromUrl.mockImplementation(
      async (target, url, point, _drop, dimensions) => {
        const id = `output-${target.children.length}`;
        target.children.push({
          id,
          type: 'image',
          url,
          points: [
            point,
            [point[0] + dimensions.width, point[1] + dimensions.height],
          ],
        });
        return id;
      }
    );
    const { buildImage, loadImage } = mocks;
    loadImage.mockResolvedValue({ naturalWidth: 1376, naturalHeight: 768 });
    buildImage.mockReturnValue({
      url: 'local.png',
      width: 400,
      height: (400 * 768) / 1376,
    });
    const input = [
      { type: 'image' as const, content: 'local.png', waitForImageLoad: true },
    ];
    for (let count = 0; count < 2; count++) {
      const result = await executeCanvasInsertion({
        board,
        referenceElementIds: ['source'],
        items: input,
      });
      expect(result.success).toBe(true);
    }
    expect(input[0]).not.toHaveProperty('dimensions');
    expect(board.children.slice(0, originals.length)).toEqual(originals);
    const outputs = board.children.slice(originals.length);
    const rectangles = outputs.map((element) => {
      const rect = board.getRectangle(element);
      if (!rect) throw new Error('Expected output rectangle');
      return rect;
    });
    expect(rectangles[0].x).toBe(520);
    expect(rectangles[0].y).toBeGreaterThanOrEqual(1120);
    expect(rectangles[0].height).toBeCloseTo((400 * 768) / 1376);
    expect(rectangles[1].y).toBeGreaterThanOrEqual(
      rectangles[0].y + rectangles[0].height + 40
    );
    expect(mocks.insertImageFromUrl.mock.calls.at(-1)?.[7]).toBe(true);
  });

  it('reserves different split aspect ratios in one non-overlapping source column', async () => {
    const board = createBoard();
    board.getRectangle = (element) =>
      RectangleClient.getRectangleByPoints(element.points);
    board.children = [
      {
        id: 'source',
        type: 'image',
        points: [
          [10, 20],
          [410, 244],
        ],
      },
    ];
    const sizes = [
      { width: 180, height: 400 },
      { width: 360, height: 400 },
      { width: 180, height: 400 },
    ];
    mocks.insertImageFromUrl.mockImplementation(
      async (target, url, point, _drop, dimensions) => {
        const id = `split-${target.children.length}`;
        target.children.push({
          id,
          type: 'image',
          url,
          points: [
            point,
            [point[0] + dimensions.width, point[1] + dimensions.height],
          ],
        });
        return id;
      }
    );
    const result = await executeCanvasInsertion({
      board,
      referenceElementIds: ['source'],
      items: sizes.map((dimensions, index) => ({
        type: 'image',
        content: `part-${index}.png`,
        dimensions,
      })),
    });
    expect(result.success).toBe(true);
    const outputs = board.children.slice(1);
    expect(outputs.map((element) => element.points[0][0])).toEqual([
      530, 530, 530,
    ]);
    expect(outputs.map((element) => element.points[0][1])).toEqual([
      20, 460, 900,
    ]);
    expect(
      outputs.map((element) => board.getRectangle(element)?.width)
    ).toEqual([180, 360, 180]);
  });

  it('persists only supported local resize fields on the inserted image', async () => {
    const board = createBoard();
    mocks.insertImageFromUrl.mockImplementation(
      async (target: PlaitBoard, url: string) => {
        target.children.push({ id: 'resized', type: 'image', url });
        return 'resized';
      }
    );
    const record = {
      type: 'resize',
      sourceWidth: 1920,
      sourceHeight: 1080,
      outputWidth: 3840,
      outputHeight: 2160,
      algorithm: 'nearest',
      createdAt: 1700000000000,
      sourcePrompt: 'A lake',
    };
    const result = await executeCanvasInsertion({
      board,
      startPoint: [0, 0],
      items: [
        {
          type: 'image',
          content: '/resized.png',
          metadata: {
            localImageOperation: { ...record, apiKey: 'do-not-copy' },
          },
        },
      ],
    });
    expect(result.success).toBe(true);
    expect(board.children[0].localImageOperation).toEqual(record);
    expect(board.children[0].generationTaskId).toBeUndefined();
    expect(JSON.stringify(board.children)).not.toContain('do-not-copy');
  });

  it('binds concurrent image metadata by the returned element ID', async () => {
    const board = createBoard();
    const first = deferred<string>();
    const second = deferred<string>();

    mocks.insertImageFromUrl.mockImplementation(
      async (targetBoard: PlaitBoard, url: string) => {
        const id = await (url.endsWith('first.png')
          ? first.promise
          : second.promise);
        targetBoard.children.push({ id, type: 'image', url } as any);
        return id;
      }
    );

    const firstInsertion = executeCanvasInsertion({
      board,
      startPoint: [0, 0],
      items: [
        {
          type: 'image',
          content: 'first.png',
          metadata: { prompt: 'first prompt', generationTaskId: 'task-first', generationNodeId: 'generation-first',
            imageGenerationRecipe: { version: 1, id: 'task-first', input: { generationType: 'image', prompt: 'first prompt', images: [] } } },
        },
      ],
    });
    const secondInsertion = executeCanvasInsertion({
      board,
      startPoint: [0, 0],
      items: [
        {
          type: 'image',
          content: 'second.png',
          metadata: {
            prompt: 'second prompt',
            generationTaskId: 'task-second',
          },
        },
      ],
    });

    second.resolve('image-second');
    const secondResult = await secondInsertion;
    board.children.push({ id: 'unrelated', type: 'text' } as any);
    first.resolve('image-first');
    const firstResult = await firstInsertion;

    expect(
      board.children.find((item) => item.id === 'image-first')
    ).toMatchObject({
      generationPrompt: 'first prompt',
      generationTaskId: 'task-first',
      generationNodeId: 'generation-first',
      imageGenerationRecipe: { version: 1, id: 'task-first', input: { generationType: 'image', prompt: 'first prompt', images: [] } },
    });
    expect(
      board.children.find((item) => item.id === 'image-second')
    ).toMatchObject({
      generationPrompt: 'second prompt',
      generationTaskId: 'task-second',
    });
    expect(
      board.children.find((item) => item.id === 'unrelated')
    ).not.toHaveProperty('generationTaskId');
    expect((firstResult.data as any).firstElementId).toBe('image-first');
    expect((secondResult.data as any).firstElementId).toBe('image-second');
  });

  it('stages multiple images with the DOM-free insertion option', async () => {
    const board = createBoard();
    mocks.insertImageFromUrl.mockImplementation(
      async (targetBoard: PlaitBoard, url: string, ...args: unknown[]) => {
        expect(args[8]).toBe(true);
        const id = `image-${targetBoard.children.length}`;
        targetBoard.children.push({ id, type: 'image', url } as any);
        return id;
      }
    );

    const result = await executeCanvasInsertion({
      board,
      items: [
        {
          type: 'image',
          content: 'first.png',
          dimensions: { width: 400, height: 400 },
        },
        {
          type: 'image',
          content: 'second.png',
          dimensions: { width: 400, height: 400 },
        },
      ],
    });

    expect(result.success).toBe(true);
    expect(board.children.map((item) => (item as any).url)).toEqual([
      'first.png',
      'second.png',
    ]);
  });

  it('preserves each generated image dimensions in a mixed-ratio group', async () => {
    const board = createBoard();
    mocks.insertImageFromUrl.mockImplementation(
      async (
        targetBoard: PlaitBoard,
        url: string,
        _point: unknown,
        _isDrop: unknown,
        dimensions: { width: number; height: number }
      ) => {
        const id = `image-${targetBoard.children.length}`;
        targetBoard.children.push({ id, type: 'image', url } as any);
        return id;
      }
    );

    const result = await insertImageGroup(
      ['landscape.png', 'portrait.png'],
      [100, 100],
      [
        { width: 512, height: 341 },
        { width: 400, height: 600 },
      ],
      board
    );

    expect(result.success).toBe(true);
    expect(mocks.insertImageFromUrl).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      'landscape.png',
      expect.anything(),
      false,
      { width: 512, height: 341 },
      true,
      false,
      true,
      true,
      expect.any(Function),
      true
    );
    expect(mocks.insertImageFromUrl).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      'portrait.png',
      expect.anything(),
      false,
      { width: 400, height: 600 },
      true,
      false,
      true,
      true,
      expect.any(Function),
      true
    );
    expect((result.data as any).items.map((item: any) => item.size)).toEqual([
      { width: 512, height: 341 },
      { width: 400, height: 600 },
    ]);
  });

  it('keeps the real board unchanged when a later staged item fails', async () => {
    const board = createBoard();
    mocks.insertImageFromUrl.mockImplementation(
      async (targetBoard: PlaitBoard, url: string) => {
        if (url === 'second.png') {
          throw new Error('second image failed');
        }
        targetBoard.children.push({
          id: 'image-first',
          type: 'image',
          url,
        } as any);
        return 'image-first';
      }
    );

    const result = await executeCanvasInsertion({
      board,
      items: [
        {
          type: 'image',
          content: 'first.png',
          dimensions: { width: 400, height: 400 },
        },
        {
          type: 'image',
          content: 'second.png',
          dimensions: { width: 400, height: 400 },
        },
      ],
    });

    expect(result).toMatchObject({
      success: false,
      error: '插入失败: second image failed',
    });
    expect(board.children).toEqual([]);
  });

  it('ends a hung generated insertion after 60 seconds and prevents its late result from committing', async () => {
    vi.useFakeTimers();
    const board = createBoard();
    let finishLoad!: () => void;
    mocks.insertImageFromUrl.mockImplementationOnce(async (stagingBoard: PlaitBoard) => {
      await new Promise<void>((resolve) => { finishLoad = resolve; });
      stagingBoard.children.push({ id: 'late-image', type: 'image', url: 'late.png' } as PlaitBoard['children'][number]);
      return 'late-image';
    });
    const pending = executeCanvasInsertion({
      board,
      startPoint: [100, 100],
      items: ['late.png', 'second.png'].map((content) => ({
        type: 'image' as const, content, dimensions: { width: 400, height: 400 }, waitForImageLoad: true,
      })),
    });
    let outcome: Awaited<typeof pending> | undefined;
    void pending.then((value) => { outcome = value; });
    await vi.advanceTimersByTimeAsync(60_000);
    try {
      expect(outcome?.success).toBe(false);
      expect(outcome?.error).toContain('插入超时');
      expect(board.children).toHaveLength(0);
      mocks.insertImageFromUrl.mockImplementationOnce(async (targetBoard: PlaitBoard) => {
        targetBoard.children.push({ id: 'retried-image', type: 'image', url: 'late.png' } as PlaitBoard['children'][number]);
        return 'retried-image';
      });
      const retried = await executeCanvasInsertion({
        board,
        startPoint: [100, 100],
        items: [{ type: 'image', content: 'late.png', dimensions: { width: 400, height: 400 }, waitForImageLoad: true }],
      });
      expect(retried.success).toBe(true);
    } finally {
      finishLoad();
      await pending;
      await vi.advanceTimersByTimeAsync(0);
      vi.useRealTimers();
    }
    expect(board.children.map((element) => element.id)).toEqual(['retried-image']);
  });

  it('stages multiple videos with the DOM-free insertion option', async () => {
    const board = createBoard();
    mocks.insertVideoFromUrl.mockImplementation(
      async (targetBoard: PlaitBoard, url: string, ...args: unknown[]) => {
        expect(args[7]).toBe(true);
        const id = `video-${targetBoard.children.length}`;
        targetBoard.children.push({ id, type: 'image', url } as any);
        return id;
      }
    );

    const result = await executeCanvasInsertion({
      board,
      items: [
        { type: 'video', content: 'first.mp4' },
        { type: 'video', content: 'second.mp4' },
      ],
    });

    expect(result.success).toBe(true);
    expect(board.children.map((item) => (item as any).url)).toEqual([
      'first.mp4',
      'second.mp4',
    ]);
  });

  it('stages multiple SVG images without a board host', async () => {
    const board = createBoard();

    const result = await executeCanvasInsertion({
      board,
      items: [
        { type: 'svg', content: '<svg></svg>' },
        { type: 'svg', content: '<svg></svg>' },
      ],
    });

    expect(result.success).toBe(true);
    expect(mocks.insertImageNodeAtPoint).toHaveBeenCalledTimes(2);
    expect(board.children).toHaveLength(2);
  });

  it('binds generation prompt metadata to an inserted audio node', async () => {
    const board = createBoard();
    mocks.insertAudioFromUrl.mockImplementation(
      async (targetBoard: PlaitBoard, url: string) => {
        const audioNode = {
          id: 'audio-generated',
          type: 'audio',
          audioUrl: url,
          points: [
            [0, 0],
            [340, 128],
          ],
          createdAt: 1,
          children: [],
        } as any;
        targetBoard.children.push(audioNode);
        return audioNode;
      }
    );

    const result = await executeCanvasInsertion({
      board,
      startPoint: [0, 0],
      items: [
        {
          type: 'audio',
          content: 'generated.mp3',
          metadata: {
            prompt: '安静的钢琴背景音乐',
            generationTaskId: 'task-audio',
          },
        },
      ],
    });

    expect(board.children[0]).toMatchObject({
      prompt: '安静的钢琴背景音乐',
      aiPrompt: '安静的钢琴背景音乐',
      generationPrompt: '安静的钢琴背景音乐',
      generationTaskId: 'task-audio',
    });
    expect((result.data as any).firstElementId).toBe('audio-generated');
  });

  it('binds every generated card to its own text item metadata', async () => {
    const board = createBoard();
    mocks.parseMarkdownToCards.mockImplementation((text: string) => [
      { title: `${text}-1`, body: 'one' },
      { title: `${text}-2`, body: 'two' },
    ]);
    mocks.insertCardsToCanvas.mockImplementation(
      (targetBoard: PlaitBoard, blocks: Array<{ title: string }>) => {
        const ids = blocks.map((block) => `card-${block.title}`);
        ids.forEach((id) =>
          targetBoard.children.push({ id, type: 'card' } as any)
        );
        return ids;
      }
    );

    const result = await executeCanvasInsertion({
      board,
      startPoint: [0, 0],
      items: [
        {
          type: 'text',
          content: 'alpha',
          metadata: { prompt: 'prompt alpha', generationTaskId: 'task-alpha' },
        },
        {
          type: 'text',
          content: 'beta',
          metadata: { prompt: 'prompt beta', generationTaskId: 'task-beta' },
        },
      ],
    });

    expect(
      board.children.filter((item) => item.id.startsWith('card-alpha'))
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ generationTaskId: 'task-alpha' }),
        expect.objectContaining({ generationTaskId: 'task-alpha' }),
      ])
    );
    expect(
      board.children.filter((item) => item.id.startsWith('card-beta'))
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ generationTaskId: 'task-beta' }),
        expect.objectContaining({ generationTaskId: 'task-beta' }),
      ])
    );
    expect(
      (result.data as any).items.map((item: any) => item.elementId)
    ).toEqual(['card-alpha-1', 'card-beta-1']);
  });

  it('does not promote an ordinary video prompt unless generation is explicit', async () => {
    const board = createBoard();
    mocks.canvasBoard = board;
    mocks.insertVideoFromUrl.mockImplementation(
      async (targetBoard: PlaitBoard, url: string) => {
        const id = `video-${targetBoard.children.length}`;
        targetBoard.children.push({ id, type: 'video', url } as any);
        return id;
      }
    );

    await executeCanvasInsertion({
      board,
      startPoint: [0, 0],
      items: [
        {
          type: 'video',
          content: 'ordinary.mp4',
          metadata: { prompt: 'display only' },
        },
      ],
    });

    expect(board.children[0]).toMatchObject({ prompt: 'display only' });
    expect(board.children[0]).not.toHaveProperty('generationPrompt');
    expect(board.children[0]).not.toHaveProperty('aiPrompt');

    await insertAIFlow(
      'generated video',
      [{ type: 'video', url: 'generated.mp4' }],
      [0, 200]
    );

    expect(
      board.children.find((item) => item.url === 'generated.mp4')
    ).toMatchObject({
      prompt: 'generated video',
      generationPrompt: 'generated video',
      aiPrompt: 'generated video',
    });
  });
});
