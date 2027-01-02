import React from 'react';
import { fireEvent, render, waitFor, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import DOMPurify from 'dompurify';
import { MermaidRenderer } from '../MermaidRenderer';

const engine = vi.hoisted(() => ({ initialize: vi.fn(), render: vi.fn() }));
vi.mock('mermaid', () => ({ default: engine }));
vi.mock('tdesign-react', () => ({
  Dialog: ({
    visible,
    children,
  }: {
    visible: boolean;
    children: React.ReactNode;
  }) => (visible ? <div data-testid="preview">{children}</div> : null),
}));
vi.mock('../../shared', () => ({
  HoverTip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
beforeEach(() => {
  engine.initialize.mockReset();
  engine.render.mockReset().mockResolvedValue({
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>开始 → 完成</text></svg>',
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('uses strict rendering and the same sanitized output for inline and enlarged diagrams', async () => {
  const sanitize = vi.spyOn(DOMPurify, 'sanitize');
  const { container, getByTestId } = render(
    <MermaidRenderer code="graph TD; A-->B" />
  );
  await waitFor(() =>
    expect(container.querySelector('svg text')?.textContent).toBe('开始 → 完成')
  );
  expect(engine.initialize).toHaveBeenCalledWith(
    expect.objectContaining({ securityLevel: 'strict' })
  );
  expect(sanitize).toHaveBeenCalledWith(
    (await engine.render.mock.results[0].value).svg,
    {
      ADD_TAGS: ['foreignobject'],
      HTML_INTEGRATION_POINTS: { foreignobject: true },
    }
  );
  const inline = container.querySelector('.mermaid-renderer__container')!;
  fireEvent.click(inline);
  expect(
    getByTestId('preview').querySelector('.mermaid-preview-content')!.innerHTML
  ).toBe(inline.innerHTML);
});

it('does not commit a completed diagram after unmount', async () => {
  let finish!: (value: { svg: string }) => void;
  engine.render.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  const view = render(<MermaidRenderer code="graph TD; A-->B" />);
  await waitFor(() => expect(engine.render).toHaveBeenCalledTimes(1));
  view.unmount();
  finish({ svg: '<svg><text>Complete</text></svg>' });
  await Promise.resolve();
  expect(view.container.innerHTML).toBe('');
});

it('preserves benign HTML labels emitted by the diagram engine', async () => {
  engine.render.mockResolvedValue({
    svg: '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">流程标签</div></foreignObject></svg>',
  });
  const { container } = render(<MermaidRenderer code="graph TD; A-->B" />);
  await waitFor(() =>
    expect(container.querySelector('foreignObject')?.textContent).toBe(
      '流程标签'
    )
  );
});
