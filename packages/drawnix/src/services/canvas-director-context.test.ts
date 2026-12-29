import { describe, expect, it } from 'vitest';
import { buildCanvasDirectorContext } from './canvas-director-context';
import { createTextElement } from '@plait/draw';

describe('buildCanvasDirectorContext', () => {
  it('keeps only bounded selected text and omits image bytes', () => {
    const board = {
      children: [
        { id: 'text-1', type: 'text', text: 'Headline', points: [[12, 34]] },
        { id: 'image-1', type: 'image', url: 'data:image/png;base64,secret' },
      ],
    } as any;

    const context = buildCanvasDirectorContext(board, ['text-1', 'image-1']);

    expect(context).toContain('Headline');
    expect(context).toContain('text-1');
    expect(context).toContain('image-1');
    expect(context).not.toContain('data:image');
  });

  it('limits selection to twenty elements and handles a missing board', () => {
    const board = {
      children: Array.from({ length: 21 }, (_, index) => ({
        id: `item-${index}`,
        type: 'text',
      })),
    } as any;
    const context = buildCanvasDirectorContext(
      board,
      board.children.map((item: { id: string }) => item.id)
    );

    expect(context).toContain('item-19');
    expect(context).not.toContain('item-20');
    expect(buildCanvasDirectorContext(null, [])).toContain('没有可用画板');
  });

  it('extracts text from Plait rich text elements', () => {
    const board = {} as any;
    const element = createTextElement(
      board,
      [[0, 0], [200, 40]],
      'selected canvas text'
    );
    board.children = [element];

    expect(
      buildCanvasDirectorContext(board, [element.id])
    ).toContain('selected canvas text');
  });
});
