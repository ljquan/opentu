// @vitest-environment jsdom

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { EnhancedChatInput } from '../EnhancedChatInput';

const chatDrawerControlMock = vi.hoisted(() => ({
  submitGenerationFromDrawer: vi.fn(async () => true),
  getActiveSessionId: vi.fn(() => 'session-1'),
}));

const generationControlsMock = vi.hoisted(() => ({
  controls: {
    generationType: 'agent',
    setGenerationType: vi.fn(),
    selectedModel: 'gpt-5.4',
    selectedModelRef: null,
    selectedSelectionKey: 'gpt-5.4',
    selectedParams: {},
    compatibleParams: [],
    selectedCount: 1,
    setSelectedCount: vi.fn(),
    currentModels: [],
    handleModelSelect: vi.fn(),
    handleModelConfigSelect: vi.fn(),
    handleParamSelect: vi.fn(),
  },
}));
const submitGenerationFromDrawerMock =
  chatDrawerControlMock.submitGenerationFromDrawer;

vi.mock('../../../contexts/ChatDrawerContext', () => ({
  useChatDrawerControl: () => chatDrawerControlMock,
}));

vi.mock('../../../hooks/usePromptHistory', () => ({
  usePromptHistory: () => ({
    addHistory: () => undefined,
  }),
}));

vi.mock('../../../i18n', () => ({
  useI18n: () => ({
    language: 'zh',
  }),
}));

vi.mock('../../../contexts/AssetContext', () => ({
  useAssets: () => ({
    addAsset: async () => undefined,
  }),
}));

vi.mock('../useChatDrawerGenerationControls', () => ({
  useChatDrawerGenerationControls: () => generationControlsMock.controls,
}));

vi.mock('../../shared/SelectedContentPreview', () => ({
  SelectedContentPreview: () => (
    <div data-testid="selected-content-preview">selected</div>
  ),
}));

vi.mock('../../ai-input-bar/GenerationTypeDropdown', () => ({
  GenerationTypeDropdown: () => <button type="button">类型</button>,
}));

vi.mock('../../ai-input-bar/ModelDropdown', () => ({
  ModelDropdown: () => <button type="button">模型</button>,
}));

vi.mock('../../ai-input-bar/ParametersDropdown', () => ({
  ParametersDropdown: () => <button type="button">参数</button>,
}));

vi.mock('../../ai-input-bar/CountDropdown', () => ({
  CountDropdown: () => <button type="button">数量</button>,
}));

vi.mock('../../media-library/MediaLibraryModal', () => ({
  MediaLibraryModal: () => <div data-testid="media-library-modal" />,
}));

vi.mock('../../icons', () => ({
  ImageUploadIcon: () => <span aria-hidden="true">upload</span>,
  MediaLibraryIcon: () => <span aria-hidden="true">library</span>,
}));

beforeEach(() => {
  generationControlsMock.controls.generationType = 'agent';
  submitGenerationFromDrawerMock.mockClear();
});

afterEach(() => {
  chatDrawerControlMock.submitGenerationFromDrawer.mockClear();
  chatDrawerControlMock.getActiveSessionId.mockClear();
  generationControlsMock.controls.generationType = 'agent';
  cleanup();
});

describe('EnhancedChatInput placeholder', () => {
  it('keeps creation controls compact and routes old generation preferences through the creation conversation', async () => {
    generationControlsMock.controls.generationType = 'image';
    const onSend = vi.fn(async (_message, accepted) => accepted());
    render(<EnhancedChatInput
      directorMode
      directorControls={<div>创作引擎选项</div>}
      activeSessionId="session-1"
      selectedContent={[{type: 'image', name: '参考图', url: '/reference.png'}]}
      onSend={onSend}
    />);
    expect(screen.queryByText('创作引擎选项')).toBeNull();
    expect(screen.queryByText('类型')).toBeNull();
    expect(screen.getByRole('button', {name: '上传图片'})).toBeTruthy();
    expect(screen.getByRole('button', {name: '从素材库选择'})).toBeTruthy();
    const settings = screen.getByRole('button', {name: '创作设置'});
    fireEvent.click(settings);
    expect(settings.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('创作引擎选项')).toBeTruthy();
    fireEvent.click(settings);
    expect(screen.queryByText('创作引擎选项')).toBeNull();
    fireEvent.change(screen.getByRole('textbox'), {target: {value: '参考这张图设计海报'}});
    fireEvent.click(screen.getByTestId('drawer-ai-send-btn'));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    expect(onSend.mock.calls[0][0].parts).toEqual([
      {type: 'text', text: '参考这张图设计海报'},
      {type: 'data-file', data: {filename: 'image-1.png', mediaType: 'image/png', url: '/reference.png'}},
    ]);
    expect(submitGenerationFromDrawerMock).not.toHaveBeenCalled();
  });

  it('shows a restored reference video beside the prompt and submits the same attachment', async () => {
    const video = JSON.stringify([{ name: 'clip.mp4', url: '/__aitu_cache__/banana-media/v.video' }]);
    const controls = generationControlsMock.controls;
    const original = { ...controls };
    Object.assign(controls, {
      generationType: 'image',
      selectedModel: 'gemini-nano-banana-3',
      compatibleParams: [{ id: 'bananaMedia' }],
      selectedParams: { bananaMedia: video },
    });
    try {
      render(<EnhancedChatInput selectedContent={[]} onSend={() => undefined} />);
      const prompt = screen.getByRole('textbox');
      expect(prompt.closest('.ai-input-composer-shell__input-area')?.contains(screen.getByText('clip.mp4'))).toBe(true);
      fireEvent.change(prompt, { target: { value: '按视频内容生成一张图' } });
      fireEvent.click(screen.getByTestId('drawer-ai-send-btn'));
      await waitFor(() => expect(submitGenerationFromDrawerMock).toHaveBeenCalledWith(
        expect.objectContaining({ selectedParams: { bananaMedia: video } })
      ));
    } finally {
      Object.assign(controls, original);
    }
  });
  it('renders through the shared drawer composer shell', () => {
    render(
      <EnhancedChatInput
        selectedContent={[]}
        onSend={() => undefined}
        placeholder="继续描述要修改的内容..."
      />
    );

    expect(screen.getByTestId('ai-input-composer-shell-drawer')).toBeTruthy();
    expect(screen.getByTestId('drawer-ai-send-btn')).toBeTruthy();
    expect(screen.getByText('类型')).toBeTruthy();
    expect(screen.getByText('模型')).toBeTruthy();
  });

  it('uses continuation copy when there is no attached content', () => {
    render(
      <EnhancedChatInput
        selectedContent={[]}
        onSend={() => undefined}
        placeholder="继续描述要修改的内容..."
      />
    );

    expect(screen.getByPlaceholderText('继续描述要修改的内容...')).toBeTruthy();
  });

  it('keeps effect-description copy when content is attached', () => {
    render(
      <EnhancedChatInput
        selectedContent={[
          {
            type: 'image',
            name: '参考图',
            url: 'data:image/png;base64,abc',
          },
        ]}
        onSend={() => undefined}
        placeholder="继续描述要修改的内容..."
      />
    );

    expect(screen.getByPlaceholderText('描述你想要的效果...')).toBeTruthy();
  });

  it('passes the active session id when submitting a drawer generation task', async () => {
    generationControlsMock.controls.generationType = 'image';

    render(
      <EnhancedChatInput
        selectedContent={[]}
        onSend={() => undefined}
        placeholder="继续描述要修改的内容..."
      />
    );

    fireEvent.change(screen.getByPlaceholderText('继续描述要修改的内容...'), {
      target: { value: '继续生成一张图' },
    });
    fireEvent.click(screen.getByTestId('drawer-ai-send-btn'));

    await waitFor(() => {
      expect(
        chatDrawerControlMock.submitGenerationFromDrawer
      ).toHaveBeenCalled();
    });
    expect(
      chatDrawerControlMock.submitGenerationFromDrawer
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: '继续生成一张图',
        targetSessionId: 'session-1',
      })
    );
  });

  it('lets the drawer queue a generation without submitting it twice', async () => {
    generationControlsMock.controls.generationType = 'image';
    const onGenerationSubmit = vi.fn(async () => true);

    render(
      <EnhancedChatInput
        selectedContent={[]}
        onSend={() => undefined}
        onGenerationSubmit={onGenerationSubmit}
      />
    );

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: '生成一张海报' },
    });
    fireEvent.click(screen.getByTestId('drawer-ai-send-btn'));

    await waitFor(() => {
      expect(onGenerationSubmit).toHaveBeenCalledTimes(1);
    });
    expect(onGenerationSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: '生成一张海报',
        generationType: 'image',
        selectedModel: 'gpt-5.4',
        targetSessionId: 'session-1',
      })
    );
    expect(submitGenerationFromDrawerMock).not.toHaveBeenCalled();
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
  });
});

describe('EnhancedChatInput implicit workflow references', () => {
  const implicitReferenceContent = [
    {
      type: 'image' as const,
      name: '上一次生成结果',
      url: '/previous-result.png',
    },
  ];

  it('uses implicit references for image edits that mention prior results', async () => {
    generationControlsMock.controls.generationType = 'image';

    render(
      <EnhancedChatInput
        selectedContent={[]}
        implicitReferenceContent={implicitReferenceContent}
        onSend={() => undefined}
      />
    );

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: '把上面的人改成小李子' },
    });
    fireEvent.click(screen.getByTestId('drawer-ai-send-btn'));

    expect(submitGenerationFromDrawerMock).toHaveBeenCalledTimes(1);
    expect(submitGenerationFromDrawerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: '把上面的人改成小李子',
        selectedContent: implicitReferenceContent,
        generationType: 'image',
      })
    );
  });

  it('does not use implicit references for unrelated image prompts', async () => {
    generationControlsMock.controls.generationType = 'image';

    render(
      <EnhancedChatInput
        selectedContent={[]}
        implicitReferenceContent={implicitReferenceContent}
        onSend={() => undefined}
      />
    );

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: '生成一只猫' },
    });
    fireEvent.click(screen.getByTestId('drawer-ai-send-btn'));

    expect(submitGenerationFromDrawerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        selectedContent: [],
      })
    );
  });

  it('uses pinned reply references and consumes them after submit', async () => {
    generationControlsMock.controls.generationType = 'image';
    const onImplicitReferenceConsumed = vi.fn();

    render(
      <EnhancedChatInput
        selectedContent={[]}
        implicitReferenceContent={implicitReferenceContent}
        implicitReferenceLabel="回复：图片生成"
        implicitReferencePinned
        onImplicitReferenceConsumed={onImplicitReferenceConsumed}
        onSend={() => undefined}
      />
    );

    expect(screen.getByText('回复：图片生成')).toBeTruthy();

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: '换成小李子' },
    });
    fireEvent.click(screen.getByTestId('drawer-ai-send-btn'));

    expect(submitGenerationFromDrawerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        selectedContent: implicitReferenceContent,
      })
    );
    await waitFor(() => {
      expect(onImplicitReferenceConsumed).toHaveBeenCalledTimes(1);
    });
  });
});
