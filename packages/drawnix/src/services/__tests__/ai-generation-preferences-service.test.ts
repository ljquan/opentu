// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
      clear: () => values.clear(),
    },
  });
});

describe('ai-generation-preferences-service', () => {
  it('keeps Muse preferences scoped and never restores media or continuation IDs', async () => {
    const service = await import('../ai-generation-preferences-service');
    const model = 'muse-video-2.0';
    const controls = { size: '720p', duration: '-1', ratio: '9:16' };
    const params = { ...controls, reference_images: '[{"image_url":"https://example.test/a.png"}]', video_media: 'old', previous_video: '{"video_id":"task_old"}', muse_previous_video: 'task_old' };
    service.saveScopedAIInputModelParams('video', model, params, 'a::' + model);
    expect(service.loadScopedAIInputModelParams('video', model, 'a::' + model)).toEqual(controls);
    expect(service.loadScopedAIInputModelParams('video', model, 'b::' + model, params)).toEqual({});
    service.saveAIVideoToolPreferences({ currentModel: model, currentSelectionKey: 'a::' + model, extraParams: params, ...controls });
    expect(service.loadScopedAIVideoToolPreferences(model, 'a::' + model).extraParams).toEqual({ ratio: '9:16' });
    service.saveScopedAIInputModelParams('video', model, { size: '720x1280' }, 'legacy::' + model);
    expect(service.loadScopedAIInputModelParams('video', model, 'legacy::' + model)).toEqual({ size: '720p', ratio: '9:16' });
  });

  it('keeps Kling 4.5 preferences scoped without reusing frames or charging for a saved upgrade', async () => {
    const service = await import('../ai-generation-preferences-service');
    const model = 'kling-4.5-preview';
    const fields = { size: '480p', duration: '4', ratio: '4:3' };
    const params = { ...fields, first_frame: 'https://example.org/start.png', draft_task_id: 'task_old' };
    service.saveScopedAIInputModelParams('video', model, params, 'a::' + model);
    expect(service.loadScopedAIInputModelParams('video', model, 'a::' + model)).toEqual(fields);
    expect(service.loadScopedAIInputModelParams('video', model, 'b::' + model, params)).toEqual({});
    service.saveAIVideoToolPreferences({ currentModel: model, currentSelectionKey: 'a::' + model, extraParams: params, ...fields });
    expect(service.loadScopedAIVideoToolPreferences(model, 'a::' + model).extraParams).toEqual({ ratio: '4:3' });
  });
  it.each(['happywan', 'happywan-prime'])('isolates %s actions and materials by model and provider', async model => {
    const service = await import('../ai-generation-preferences-service');
    const params = { size: '480P', duration: '-1', audio: 'false', reference_task_type: 'edit', reference_videos: '["https://media.example.test/a.mp4"]', seed: '0', prompt_extend: 'true' };
    service.saveScopedAIInputModelParams('video', model, params, 'provider-a::' + model);
    const restored = service.loadScopedAIInputModelParams('video', model, 'provider-a::' + model);
    expect(restored).toMatchObject({ size: '480P', duration: '-1', audio: 'false', reference_task_type: 'edit', reference_videos: params.reference_videos });
    expect(restored).not.toHaveProperty('seed');
    expect(restored).not.toHaveProperty('prompt_extend');
    const other = service.loadScopedAIInputModelParams('video', model, 'provider-b::' + model, params);
    expect(other).not.toHaveProperty('reference_videos');
    expect(other).not.toHaveProperty('reference_task_type');
    expect(other).toMatchObject({ size: '480P', duration: '-1', audio: 'false' });
  });

  it('restores FLUX 3.1 framing and resolution in the canvas bar and image tool', async () => {
    const service = await import('../ai-generation-preferences-service');
    const model = 'flux-3.1-image';
    expect(service.sanitizeImageToolExtraParams(model, { size: '1536x1024' }))
      .toMatchObject({ size: '3x2', resolution: 'auto' });
    for (const resolution of ['1k', '2k', '4k']) {
      const selectedParams = { size: '9x16', resolution, output_format: 'jpeg', response_format: 'b64_json', safety_tolerance: '0' };
      service.saveAIInputPreferences({ generationType: 'image', selectedModel: model,
        selectedCount: 1, selectedSkillId: '', selectedParams });
      expect(service.loadAIInputPreferences().selectedParams).toEqual(selectedParams);
      service.saveAIImageToolPreferences({ currentModel: model, currentSelectionKey: 'tuzi::' + model,
        extraParams: selectedParams, aspectRatio: '9:16' });
      expect(service.loadScopedAIImageToolPreferences(model, 'tuzi::' + model))
        .toMatchObject({ extraParams: selectedParams, aspectRatio: '9:16' });
    }
  });

  describe('canvas generation count on reload', () => {
    const sharedPreferences = {
      generationType: 'image' as const,
      selectedModel: 'gpt-image-2.5-sunburst',
      selectedParams: {},
      selectedSkillId: 'auto',
      selectedCount: 5,
    };

    it('opens with one even when an old shared or restored chat count is five', async () => {
      const service = await import('../ai-generation-preferences-service');
      expect(service.loadCanvasGenerationCount()).toBe(1);
      service.saveAIInputPreferences(sharedPreferences);
      expect(service.loadAIInputPreferences().selectedCount).toBe(5);
      expect(service.loadCanvasGenerationCount()).toBe(1);
    });

    it('restores only the last explicit canvas choice, including a change back to one', async () => {
      const service = await import('../ai-generation-preferences-service');
      for (const count of [5, 2, 1]) {
        service.saveCanvasGenerationCount(count);
        service.saveAIInputPreferences({ ...sharedPreferences, selectedCount: count === 5 ? 1 : 5 });
        expect(service.loadCanvasGenerationCount()).toBe(count);
      }
    });

    it('falls back to one for invalid stored counts', async () => {
      const { LS_KEYS } = await import('../../constants/storage-keys');
      const service = await import('../ai-generation-preferences-service');
      localStorage.setItem(LS_KEYS.CANVAS_GENERATION_COUNT, JSON.stringify({ value: 99 }));
      service.saveCanvasGenerationCount(0);
      expect(service.loadCanvasGenerationCount()).toBe(1);
    });
  });

  it('defaults Seedream 5.5 to no watermark and persists explicit watermark choices', async () => {
    const service = await import('../ai-generation-preferences-service');
    const modelId = 'doubao-seedream-5-5-261028';
    expect(service.sanitizeImageToolExtraParams(modelId, {}).watermark).toBe('false');
    expect(service.sanitizeImageToolExtraParams(modelId, { watermark: 'invalid' }).watermark).toBe('false');
    for (const watermark of ['true', 'false']) {
      service.saveAIInputPreferences({ generationType: 'image', selectedModel: modelId,
        selectedCount: 1, selectedSkillId: '', selectedParams: { watermark } });
      expect(service.loadAIInputPreferences().selectedParams.watermark).toBe(watermark);
      service.saveAIImageToolPreferences({ currentModel: modelId,
        currentSelectionKey: `provider::${modelId}`, extraParams: { watermark }, aspectRatio: '1:1' });
      expect(service.loadScopedAIImageToolPreferences(modelId, `provider::${modelId}`).extraParams.watermark)
        .toBe(watermark);
    }
  });

  it('persists Seedream 5.5 ratio and tier and replaces the removed layer-only size', async () => {
    const service = await import('../ai-generation-preferences-service');
    const modelId = 'doubao-seedream-5-5-261028';
    const selectedParams = { size: '1.5K', aspect_ratio: '16x9', background: 'transparent', output_format: 'png' };
    service.saveAIInputPreferences({ generationType: 'image', selectedModel: modelId,
      selectedCount: 1, selectedSkillId: '', selectedParams });
    expect(service.loadAIInputPreferences().selectedParams).toMatchObject(selectedParams);
    service.saveAIImageToolPreferences({ currentModel: modelId,
      currentSelectionKey: `provider::${modelId}`, extraParams: selectedParams, aspectRatio: '16:9' });
    expect(service.loadScopedAIImageToolPreferences(modelId, `provider::${modelId}`).extraParams)
      .toMatchObject(selectedParams);
    expect(service.sanitizeImageToolExtraParams(modelId, { size: 'auto' }))
      .toMatchObject({ size: '2K', aspect_ratio: '1x1' });
    expect(service.sanitizeImageToolExtraParams(modelId, { size: '1K', aspect_ratio: 'invalid' }))
      .toMatchObject({ size: '1K', aspect_ratio: '1x1' });
  });

  it('restores advanced video fields per model and provider without embedding media bytes', async () => {
    const service = await import('../ai-generation-preferences-service');
    const media = JSON.stringify([{ type: 'reference_videos', url: 'https://media.example.test/a.mp4' }]);
    service.saveAIVideoToolPreferences({ currentModel: 'wan3.0-video', currentSelectionKey: 'p-a::wan3.0-video', duration: '-1', size: '480P',
      extraParams: { video_media: media, audio: 'false', prompt_extend: 'true', seed: '0', reference_mode: 'mixed' } });
    expect(service.loadScopedAIVideoToolPreferences('wan3.0-video', 'p-a::wan3.0-video')).toMatchObject({ duration: '-1', size: '480P',
      extraParams: { video_media: media, audio: 'false', prompt_extend: 'true', seed: '0', reference_mode: 'mixed' } });
    expect(service.loadScopedAIVideoToolPreferences('kling-4.0', 'p-b::kling-4.0').extraParams).not.toHaveProperty('video_media');
    expect(service.loadScopedAIInputModelParams('video', 'kling-4.0', 'p-b::kling-4.0', { video_media: media })).not.toHaveProperty('video_media');
    expect(service.loadScopedAIVideoToolPreferences('wan3.0-video', 'p-b::wan3.0-video').extraParams).not.toHaveProperty('video_media');
    service.saveAIVideoToolPreferences({ currentModel: 'gemini-omni-1.2-flash', duration: '10', size: '1080x1920',
      extraParams: { video_task: 'extend', previous_interaction_id: 'task_previous' } });
    expect(service.loadAIVideoToolPreferences('gemini-omni-1.2-flash')).toMatchObject({ size: '1080p', extraParams: { ratio: '9:16', video_task: 'extend', previous_interaction_id: 'task_previous' } });
  });

  it.each([
    ['1680x720', '720p', '21:9'],
    ['1080x1920', '1080p', '9:16'],
  ])('restores Kling legacy %s across input and video tool preferences', async (legacy, size, ratio) => {
    const service = await import('../ai-generation-preferences-service');
    service.saveAIInputPreferences({ generationType: 'video', selectedModel: 'kling-4.0', selectedCount: 1,
      selectedSkillId: '', selectedParams: { size: legacy, duration: '3' } });
    expect(service.loadAIInputPreferences().selectedParams).toMatchObject({ size, ratio, duration: '3' });
    service.saveScopedAIInputModelParams('video', 'kling-4.0', { size: legacy }, 'provider-k::kling-4.0');
    expect(service.loadScopedAIInputModelParams('video', 'kling-4.0', 'provider-k::kling-4.0')).toMatchObject({ size, ratio });
    service.saveAIVideoToolPreferences({ currentModel: 'kling-4.0', currentSelectionKey: 'provider-k::kling-4.0',
      duration: '3', size: legacy, extraParams: { watermark: 'false' } });
    expect(service.loadScopedAIVideoToolPreferences('kling-4.0', 'provider-k::kling-4.0'))
      .toMatchObject({ size, duration: '3', extraParams: { ratio, watermark: 'false' } });
  });


  it.each(['2048x2048', '4096x4096'])(
    'GPT Image 2.6 migrates legacy square size %s to ratio and resolution across the series', async (size) => {
      const service = await import('../ai-generation-preferences-service');
      const selectedParams = { size, gpt_image_26_output: 'auto', background: 'transparent' };
      service.saveAIInputPreferences({ generationType: 'image', selectedModel: 'gpt-image-2.6',
        selectedCount: 1, selectedSkillId: '', selectedParams });
      const expected = { ...selectedParams, size: '1x1', resolution: size === '2048x2048' ? '2k' : '4k' };
      expect(service.loadAIInputPreferences().selectedParams).toMatchObject(expected);
      service.saveAIImageToolPreferences({ currentModel: 'gpt-image-2.6',
        currentSelectionKey: 'provider-a::gpt-image-2.6', extraParams: selectedParams, aspectRatio: '1:1' });
      expect(service.loadScopedAIImageToolPreferences('gpt-image-2.6', 'provider-a::gpt-image-2.6'))
        .toMatchObject({ extraParams: expected, aspectRatio: '1:1' });
      for (const model of ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst']) {
        expect(service.sanitizeImageToolExtraParams(model, selectedParams)).toMatchObject(expected);
      }
      expect(service.sanitizeImageToolExtraParams('gpt-image-2.6-1k', selectedParams).size).toBe('auto');
    }
  );

  it.each(['gpt-image-2.6', 'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'])(
    'GPT Image 2.6 series does not promote stale %s quality tiers into new resolution selections', async (model) => {
      const service = await import('../ai-generation-preferences-service');
      expect(service.sanitizeImageToolExtraParams(model, { size: '16x9', quality: '4k' }))
        .toMatchObject({ size: '16x9', resolution: 'auto', quality: 'auto' });
    }
  );

  it.each(['gpt-image-2.6', 'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'])(
    'GPT Image 2.6 series restores %s non-square ratio and resolution in both entry points', async (model) => {
    const service = await import('../ai-generation-preferences-service');
    const selectedParams = { size: '3x4', resolution: '4k', gpt_image_26_output: 'auto' };
    service.saveAIInputPreferences({ generationType: 'image', selectedModel: model,
      selectedCount: 1, selectedSkillId: '', selectedParams });
    expect(service.loadAIInputPreferences().selectedParams).toMatchObject(selectedParams);
    service.saveAIImageToolPreferences({ currentModel: model,
      currentSelectionKey: `provider-a::${model}`, extraParams: selectedParams, aspectRatio: '3:4' });
    expect(service.loadScopedAIImageToolPreferences(model, `provider-a::${model}`))
      .toMatchObject({ extraParams: selectedParams, aspectRatio: '3:4' });
  });

  it.each(['gpt-image-2.6', 'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'])(
    '%s restores both saved GIF mode values to the single parameter GIF option', async (modelId) => {
      const service = await import('../ai-generation-preferences-service');
      for (const output of ['gif', 'gif_official']) {
        const params = { gpt_image_26_output: output, frame_count: '48', background: 'transparent' };
        expect(service.sanitizeImageToolExtraParams(modelId, params)).toMatchObject({
          ...params, gpt_image_26_output: 'gif_official',
        });
        service.saveAIInputPreferences({ generationType: 'image', selectedModel: modelId,
          selectedCount: 1, selectedSkillId: '', selectedParams: params });
        expect(service.loadAIInputPreferences().selectedParams).toMatchObject({
          ...params, gpt_image_26_output: 'gif_official',
        });
      }
      expect(service.sanitizeImageToolExtraParams('gpt-image-2.6-1k', { gpt_image_26_output: 'gif' }))
        .toMatchObject({ gpt_image_26_output: 'gif' });
    }
  );

  it('restores non-default native actions while keeping file bytes out of localStorage preferences', async () => {
    const models = await import('../../constants/model-config');
    const modelSpy = vi.spyOn(models, 'getModelConfig').mockReturnValue({ id: 'suno_act_mp4', type: 'audio' } as ReturnType<typeof models.getModelConfig>);
    try {
      const service = await import('../ai-generation-preferences-service');
      const selectedParams = { sunoNativeAction: 'voice-generate', taskId: 'public', verifyUrl: 'https://cdn.test/verify.wav', voiceName: 'Singer', file: 'data:audio/wav;base64,YQ==', base64Data: 'YQ==' };
      service.saveAIInputPreferences({ generationType: 'audio', selectedModel: 'suno_act_mp4', selectedCount: 1, selectedSkillId: '', selectedParams });
      service.saveScopedAIInputModelParams('audio', 'suno_act_mp4', selectedParams, 'p');
      expect(service.loadAIInputPreferences().selectedParams).toMatchObject({ sunoNativeAction: 'voice-generate', verifyUrl: selectedParams.verifyUrl, voiceName: 'Singer' });
      expect(service.loadAIInputPreferences().selectedParams.file).toBeUndefined();
      const scoped = service.loadScopedAIInputModelParams('audio', 'suno_act_mp4', 'p');
      expect(scoped.file).toBeUndefined(); expect(scoped.base64Data).toBeUndefined();
    } finally { modelSpy.mockRestore(); }
  });

  it('restores native Suno resource and format selections without treating arrays as single enum values', async () => {
    const models = await import('../../constants/model-config');
    const modelSpy = vi.spyOn(models, 'getModelConfig').mockReturnValue({ id: 'suno/download', type: 'audio' } as ReturnType<typeof models.getModelConfig>);
    try {
      const { saveAIInputPreferences, loadAIInputPreferences } = await import('../ai-generation-preferences-service');
      saveAIInputPreferences({ generationType: 'audio', selectedModel: 'suno/download', selectedCount: 1, selectedSkillId: '',
        selectedParams: { music_id: 'public-music', formats: '["mp3","wav"]' } });
      expect(loadAIInputPreferences().selectedParams).toEqual({ music_id: 'public-music', formats: '["mp3","wav"]' });
    } finally { modelSpy.mockRestore(); }
  });
  it('keeps channel-specific video controls scoped while preserving false and zero', async () => {
    const bindingUtils = await import('../video-binding-utils');
    const compatible = vi.spyOn(bindingUtils, 'getEffectiveVideoCompatibleParams').mockImplementation((_id, ref) => {
      const supported = typeof ref === 'object' && ref?.profileId === 'supported';
      return [
        { id: 'size', label: 'Size', valueType: 'enum', options: [{ value: '1280x720', label: 'Landscape' }], defaultValue: '1280x720', compatibleModels: ['veo3.1'], modelType: 'video' },
        { id: 'duration', label: 'Duration', valueType: 'enum', options: [{ value: '8', label: '8' }], defaultValue: '8', compatibleModels: ['veo3.1'], modelType: 'video' },
        ...(supported ? [
          { id: 'generate_audio', label: 'Audio', valueType: 'enum' as const, options: [{ value: 'false', label: 'Off' }, { value: 'true', label: 'On' }], compatibleModels: ['veo3.1'], modelType: 'video' as const },
          { id: 'seed', label: 'Seed', valueType: 'number' as const, compatibleModels: ['veo3.1'], modelType: 'video' as const },
        ] : []),
      ];
    });
    const { saveAIVideoToolPreferences, loadScopedAIVideoToolPreferences } = await import('../ai-generation-preferences-service');
    saveAIVideoToolPreferences({ currentModel: 'veo3.1', currentSelectionKey: 'supported::veo3.1', size: '1280x720', duration: '8', extraParams: { generate_audio: 'false', seed: '0' } });
    expect(loadScopedAIVideoToolPreferences('veo3.1', 'supported::veo3.1').extraParams).toEqual({ generate_audio: 'false', seed: '0' });
    expect(loadScopedAIVideoToolPreferences('veo3.1', 'unknown::veo3.1').extraParams).toEqual({});
    compatible.mockRestore();
  });
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  it.each(['gpt-image-2.5', 'gpt-image-2.5-vip', 'gpt-image-2.5-sunburst', 'gpt-image-2.5-flare'])(
    '%s 保留 4K 偏好并修正尺寸，将已移除的计费档恢复为自动',
    async (modelId) => {
      const { sanitizeImageToolExtraParams } = await import('../ai-generation-preferences-service');
      expect(sanitizeImageToolExtraParams(modelId, {
        size: 'auto', resolution: '4k',
      })).toMatchObject({ size: 'auto', resolution: '4k' });
      expect(sanitizeImageToolExtraParams(modelId, {
        size: 'auto', resolution: '2k',
      })).toMatchObject({ size: 'auto', resolution: '2k' });
      expect(sanitizeImageToolExtraParams(modelId, {
        size: '1536x1024', resolution: '4k',
      })).toMatchObject({ size: '3x2', resolution: '4k' });
      expect(sanitizeImageToolExtraParams(modelId, {
        size: 'auto', resolution: 'auto',
      })).toMatchObject({ size: 'auto', resolution: 'auto' });
      expect(sanitizeImageToolExtraParams(modelId, {
        size: '2x3', resolution: 'billing-1k',
      })).toMatchObject({ size: '2x3', resolution: 'auto' });
    }
  );

  it.each(['gpt-image-2', 'gpt-image-2-vip'])(
    '%s retains automatic aspect ratio with the selected K tier',
    async (modelId) => {
      const { sanitizeImageToolExtraParams } = await import('../ai-generation-preferences-service');
      for (const resolution of ['1k', '2k', '4k']) {
        expect(sanitizeImageToolExtraParams(modelId, {
          size: 'auto', resolution, quality: 'medium',
        })).toMatchObject({ size: 'auto', resolution, quality: 'medium' });
      }
    }
  );

  it.each(['gpt-image-2', 'gpt-image-2.5-sunburst', 'gpt-image-2.5-flare'])(
    '%s persists background independently of size and quality', async (modelId) => {
      const {
        saveAIImageToolPreferences, loadScopedAIImageToolPreferences,
        sanitizeImageToolExtraParams,
      } = await import('../ai-generation-preferences-service');
      for (const background of ['auto', 'transparent', 'opaque']) {
        const extraParams = { size: 'auto', resolution: '2k', quality: 'high', background };
        saveAIImageToolPreferences({
          currentModel: modelId, currentSelectionKey: `provider::${modelId}`,
          extraParams, aspectRatio: 'auto',
        });
        expect(loadScopedAIImageToolPreferences(modelId, `provider::${modelId}`).extraParams)
          .toMatchObject({
            ...extraParams,
            background: modelId === 'gpt-image-2' && background === 'transparent'
              ? 'auto' : background,
          });
      }
      expect(sanitizeImageToolExtraParams(modelId, { background: 'invalid' }).background)
        .toBe('auto');
      expect(sanitizeImageToolExtraParams('doubao-seedream-4-5-251128', { background: 'transparent' }))
        .not.toHaveProperty('background');
    }
  );

  it('兼容旧 text 偏好并恢复为 agent 模式', async () => {
    localStorage.setItem(
      'aitu_ai_input_preferences',
      JSON.stringify({
        value: {
          generationType: 'text',
          selectedModel: 'deepseek-v3.2',
          selectedParams: {},
          selectedCount: 1,
          selectedSkillId: 'skill-123',
        },
        updatedAt: Date.now(),
      })
    );

    const { loadAIInputPreferences } = await import(
      '../ai-generation-preferences-service'
    );

    expect(loadAIInputPreferences()).toMatchObject({
      generationType: 'agent',
      selectedModel: 'deepseek-v3.2',
      selectedCount: 1,
      selectedSkillId: 'skill-123',
    });
  });

  it('保存并恢复文本生成模式偏好', async () => {
    const { loadAIInputPreferences, saveAIInputPreferences } = await import(
      '../ai-generation-preferences-service'
    );

    saveAIInputPreferences({
      generationType: 'agent',
      selectedModel: 'deepseek-v3.2',
      selectedParams: {},
      selectedCount: 1,
      selectedSkillId: 'skill-123',
    });

    saveAIInputPreferences({
      generationType: 'text',
      selectedModel: 'deepseek-v3.2',
      selectedParams: {},
      selectedCount: 1,
      selectedSkillId: 'auto',
    });

    expect(loadAIInputPreferences()).toMatchObject({
      generationType: 'text',
      selectedModel: 'deepseek-v3.2',
      selectedCount: 1,
    });
  });

  it('按 selectionKey 为 AI 输入栏隔离模型参数', async () => {
    const { loadScopedAIInputModelParams, saveScopedAIInputModelParams } =
      await import('../ai-generation-preferences-service');

    saveScopedAIInputModelParams(
      'audio',
      'suno_music',
      { sunoAction: 'music', instrumental: 'true' },
      'provider-a::suno_music'
    );
    saveScopedAIInputModelParams(
      'audio',
      'suno_music',
      { sunoAction: 'lyrics' },
      'provider-b::suno_music'
    );

    expect(
      loadScopedAIInputModelParams(
        'audio',
        'suno_music',
        'provider-a::suno_music'
      )
    ).toMatchObject({ sunoAction: 'music', instrumental: 'true' });
    expect(
      loadScopedAIInputModelParams(
        'audio',
        'suno_music',
        'provider-b::suno_music'
      )
    ).toMatchObject({ sunoAction: 'lyrics' });
  });

  it('restores Nano Banana 3 search and local file references only for the saved group', async () => {
    const { loadScopedAIImageToolPreferences, saveAIImageToolPreferences, loadScopedAIInputModelParams } =
      await import('../ai-generation-preferences-service');
    const model = 'gemini-nano-banana-3';
    const file = JSON.stringify([{ url: '/__aitu_cache__/banana-media/my.pdf', name: 'slides.pdf' }]);
    const controls = { bananaMedia: file, bananaSearch: 'web_image', bananaThinking: 'HIGH', bananaBackground: 'AUTO' };
    saveAIImageToolPreferences({ currentModel: model, currentSelectionKey: 'gateway::' + model, aspectRatio: 'auto', extraParams: controls });
    expect(loadScopedAIImageToolPreferences(model, 'gateway::' + model).extraParams).toMatchObject(controls);
    expect(loadScopedAIInputModelParams('image', model, 'gateway::' + model)).toMatchObject(controls);
    expect(loadScopedAIImageToolPreferences(model, 'fresh::' + model).extraParams).not.toHaveProperty('bananaMedia');
    expect(loadScopedAIInputModelParams('image', model, 'fresh::' + model, controls)).not.toHaveProperty('bananaSearch');
    saveAIImageToolPreferences({ currentModel: model, currentSelectionKey: 'gateway::' + model, aspectRatio: 'auto', extraParams: {} });
    expect(loadScopedAIInputModelParams('image', model, 'gateway::' + model)).not.toHaveProperty('bananaMedia');
  });
  it('restores a provider-scoped Nano Banana 3 edit with its 8K tier', async () => {
    const { loadScopedAIImageToolPreferences, saveAIImageToolPreferences } = await import('../ai-generation-preferences-service');
    const currentModel = 'gemini-nano-banana-3';
    const currentSelectionKey = 'tuzi::' + currentModel;
    saveAIImageToolPreferences({ currentModel, currentSelectionKey, aspectRatio: '9:16',
      extraParams: { size: '9x16', imageSize: '8K', thinking: 'high' } });
    const restored = loadScopedAIImageToolPreferences(currentModel, currentSelectionKey);
    expect(restored.extraParams).toMatchObject({ size: '9x16', imageSize: '8K' });
    expect(restored.extraParams).not.toHaveProperty('thinking');
  });

  it('persists Flash tiers and controls per provider without legacy Seedream parameters', async () => {
    const { loadScopedAIImageToolPreferences, saveAIImageToolPreferences } = await import('../ai-generation-preferences-service');
    const modelId = 'doubao-seedream-5-0-flash-260915';
    saveAIImageToolPreferences({ currentModel: modelId, currentSelectionKey: `provider-a::${modelId}`, aspectRatio: 'auto',
      extraParams: { size: '1.5K', background: 'transparent', output_format: 'png', watermark: 'false', optimize_prompt_mode: 'standard', seedream_quality: '3k' } });
    const stored = loadScopedAIImageToolPreferences(modelId, `provider-a::${modelId}`).extraParams;
    expect(stored).toMatchObject({ size: '1.5K', background: 'transparent', output_format: 'png', watermark: 'false', optimize_prompt_mode: 'standard' });
    expect(stored).not.toHaveProperty('seedream_quality');
    saveAIImageToolPreferences({ currentModel: modelId, currentSelectionKey: `provider-b::${modelId}`, aspectRatio: 'auto',
      extraParams: { size: '2K', background: 'opaque', watermark: 'true' } });
    expect(loadScopedAIImageToolPreferences(modelId, `provider-b::${modelId}`).extraParams).toMatchObject({ size: '2K', background: 'opaque', watermark: 'true' });
    expect(loadScopedAIImageToolPreferences(modelId, `provider-a::${modelId}`).extraParams).toMatchObject({ size: '1.5K', background: 'transparent', watermark: 'false' });
  });

  it.each([
    ['doubao-seedream-4-5-251128', '4k'],
    ['doubao-seedream-5-0-lite-260128', '3k'],
    ['seedream-5.0', '3k'],
  ])('按 %s 模型作用域恢复图片工具偏好', async (modelId, quality) => {
    const { loadScopedAIImageToolPreferences, saveAIImageToolPreferences } =
      await import('../ai-generation-preferences-service');

    saveAIImageToolPreferences({
      currentModel: modelId,
      currentSelectionKey: `provider-a::${modelId}`,
      extraParams: { seedream_quality: quality },
      aspectRatio: '16:9',
    });

    expect(
      loadScopedAIImageToolPreferences(
        modelId,
        `provider-a::${modelId}`
      )
    ).toMatchObject({
      extraParams: { size: '16x9', seedream_quality: quality },
      aspectRatio: '16:9',
    });
  });

  it.each([
    ['auto', 'auto', 'auto'],
    ['1:1', '1x1', '1:1'],
    ['2:3', '2x3', '2:3'],
    ['3:2', '3x2', '3:2'],
    ['3:4', '3x4', '3:4'],
    ['4:3', '4x3', '4:3'],
    ['4:5', '4x5', '4:5'],
    ['5:4', '5x4', '5:4'],
    ['9:16', '9x16', '9:16'],
    ['16:9', '16x9', '16:9'],
    ['1:4', 'auto', 'auto'],
    ['21:9', '21x9', 'auto'],
  ])(
    'GPT Image 2.5 将图片工具比例 %s 保留为扩展比例 %s',
    async (aspectRatio, expectedSize, expectedAspectRatio) => {
      const {
        loadScopedAIImageToolPreferences,
        loadScopedAIInputModelParams,
        saveAIImageToolPreferences,
      } = await import('../ai-generation-preferences-service');

      saveAIImageToolPreferences({
        currentModel: 'gpt-image-2.5',
        currentSelectionKey: 'provider-a::gpt-image-2.5',
        extraParams: {},
        aspectRatio,
      });

      expect(
        loadScopedAIImageToolPreferences(
          'gpt-image-2.5',
          'provider-a::gpt-image-2.5'
        )
      ).toMatchObject({
        extraParams: {
          size: expectedSize,
          resolution: 'auto',
          quality: 'auto',
        },
        aspectRatio: expectedAspectRatio,
      });
      expect(
        loadScopedAIInputModelParams(
          'image',
          'gpt-image-2.5',
          'provider-a::gpt-image-2.5'
        )
      ).toMatchObject({ size: expectedSize });
    }
  );

  it('将 GPT Image 的旧 quality 档位偏好迁移到 resolution', async () => {
    localStorage.setItem(
      'aitu_ai_image_tool_preferences',
      JSON.stringify({
        value: {
          currentModel: 'gpt-image-2',
          currentSelectionKey: 'provider-a::gpt-image-2',
          extraParams: {
            quality: '2k',
          },
          aspectRatio: '16:9',
          scopedPreferences: {
            'provider-a::gpt-image-2': {
              modelId: 'gpt-image-2',
              selectionKey: 'provider-a::gpt-image-2',
              extraParams: {
                quality: '2k',
              },
              aspectRatio: '16:9',
            },
          },
        },
        updatedAt: Date.now(),
      })
    );

    const { loadScopedAIImageToolPreferences } = await import(
      '../ai-generation-preferences-service'
    );

    expect(
      loadScopedAIImageToolPreferences('gpt-image-2', 'provider-a::gpt-image-2')
    ).toMatchObject({
      extraParams: {
        size: '16x9',
        resolution: '2k',
        quality: 'auto',
      },
      aspectRatio: '16:9',
    });
  });

  it('AI 图片工具优先对齐 AI 输入栏的图片模型参数', async () => {
    const {
      loadScopedAIImageToolPreferences,
      saveAIImageToolPreferences,
      saveScopedAIInputModelParams,
    } = await import('../ai-generation-preferences-service');

    saveAIImageToolPreferences({
      currentModel: 'gpt-image-2',
      currentSelectionKey: 'provider-a::gpt-image-2',
      extraParams: {
        resolution: '1k',
        quality: 'auto',
      },
      aspectRatio: '16:9',
    });
    saveScopedAIInputModelParams(
      'image',
      'gpt-image-2',
      {
        size: '16x9',
        resolution: '4k',
        quality: 'high',
      },
      'provider-a::gpt-image-2'
    );

    expect(
      loadScopedAIImageToolPreferences('gpt-image-2', 'provider-a::gpt-image-2')
    ).toMatchObject({
      extraParams: {
        size: '16x9',
        resolution: '4k',
        quality: 'high',
      },
      aspectRatio: '16:9',
    });
  });

  it('AI 图片工具保存参数时同步回 AI 输入栏并更新尺寸参数', async () => {
    const {
      loadScopedAIInputModelParams,
      saveAIImageToolPreferences,
      saveScopedAIInputModelParams,
    } = await import('../ai-generation-preferences-service');

    saveScopedAIInputModelParams(
      'image',
      'gpt-image-2',
      {
        size: '3x4',
        resolution: '1k',
        quality: 'auto',
      },
      'provider-a::gpt-image-2'
    );
    saveAIImageToolPreferences({
      currentModel: 'gpt-image-2',
      currentSelectionKey: 'provider-a::gpt-image-2',
      extraParams: {
        resolution: '2k',
        quality: 'medium',
      },
      aspectRatio: '16:9',
    });

    expect(
      loadScopedAIInputModelParams(
        'image',
        'gpt-image-2',
        'provider-a::gpt-image-2'
      )
    ).toMatchObject({
      size: '16x9',
      resolution: '2k',
      quality: 'medium',
    });
  });

  it('保留 Gemini preview 的旧 quality 档位语义', async () => {
    localStorage.setItem(
      'aitu_ai_image_tool_preferences',
      JSON.stringify({
        value: {
          currentModel: 'gemini-3-pro-image-preview',
          currentSelectionKey: 'provider-a::gemini-3-pro-image-preview',
          extraParams: {
            quality: '4k',
          },
          aspectRatio: '1:1',
          scopedPreferences: {
            'provider-a::gemini-3-pro-image-preview': {
              modelId: 'gemini-3-pro-image-preview',
              selectionKey: 'provider-a::gemini-3-pro-image-preview',
              extraParams: {
                quality: '4k',
              },
              aspectRatio: '1:1',
            },
          },
        },
        updatedAt: Date.now(),
      })
    );

    const { loadScopedAIImageToolPreferences } = await import(
      '../ai-generation-preferences-service'
    );

    expect(
      loadScopedAIImageToolPreferences(
        'gemini-3-pro-image-preview',
        'provider-a::gemini-3-pro-image-preview'
      )
    ).toMatchObject({
      extraParams: {
        size: '1x1',
        quality: '4k',
      },
      aspectRatio: '1:1',
    });
  });

  it('按模型作用域恢复视频工具偏好', async () => {
    const { loadScopedAIVideoToolPreferences, saveAIVideoToolPreferences } =
      await import('../ai-generation-preferences-service');

    saveAIVideoToolPreferences({
      currentModel: 'kling_video',
      currentSelectionKey: 'provider-a::kling_video',
      extraParams: { model_name: 'kling-v3' },
      duration: '10',
      size: '1024x1024',
    });

    expect(
      loadScopedAIVideoToolPreferences('kling_video', 'provider-a::kling_video')
    ).toMatchObject({
      extraParams: { model_name: 'kling-v3' },
      duration: '10',
      size: '1024x1024',
    });
  });

  it('AI 视频工具优先对齐 AI 输入栏的视频模型参数', async () => {
    const {
      loadScopedAIVideoToolPreferences,
      saveAIVideoToolPreferences,
      saveScopedAIInputModelParams,
    } = await import('../ai-generation-preferences-service');

    saveAIVideoToolPreferences({
      currentModel: 'kling_video',
      currentSelectionKey: 'provider-a::kling_video',
      extraParams: { model_name: 'kling-v1-6' },
      duration: '5',
      size: '1280x720',
    });
    saveScopedAIInputModelParams(
      'video',
      'kling_video',
      {
        duration: '10',
        size: '1024x1024',
        model_name: 'kling-v3',
        klingAction2: 'text2video',
      },
      'provider-a::kling_video'
    );

    expect(
      loadScopedAIVideoToolPreferences('kling_video', 'provider-a::kling_video')
    ).toMatchObject({
      extraParams: {
        model_name: 'kling-v3',
        klingAction2: 'text2video',
      },
      duration: '10',
      size: '1024x1024',
    });
  });

  it('迁移 Seedance 2.0 的旧组合尺寸偏好', async () => {
    const { loadScopedAIVideoToolPreferences, saveScopedAIInputModelParams } =
      await import('../ai-generation-preferences-service');

    saveScopedAIInputModelParams(
      'video',
      'doubao-seedance-2-0-260128',
      {
        duration: '8',
        size: '480p@21:9',
      },
      'provider-a::doubao-seedance-2-0-260128'
    );

    expect(
      loadScopedAIVideoToolPreferences(
        'doubao-seedance-2-0-260128',
        'provider-a::doubao-seedance-2-0-260128'
      )
    ).toMatchObject({
      duration: '8',
      size: '480p',
      extraParams: expect.objectContaining({ ratio: '21:9' }),
    });
  });

  it('迁移 Seedance 2.5 的旧组合偏好时保留支持的分辨率并拆出比例', async () => {
    const { loadScopedAIVideoToolPreferences, saveScopedAIInputModelParams } =
      await import('../ai-generation-preferences-service');

    saveScopedAIInputModelParams(
      'video',
      'doubao-seedance-2-5-260628',
      {
        duration: '30',
        size: '1080p@1:1',
      },
      'provider-a::doubao-seedance-2-5-260628'
    );

    expect(
      loadScopedAIVideoToolPreferences(
        'doubao-seedance-2-5-260628',
        'provider-a::doubao-seedance-2-5-260628'
      )
    ).toMatchObject({
      duration: '30',
      size: '1080p',
      extraParams: expect.objectContaining({ ratio: '1:1' }),
    });
  });

  it('AI 视频工具保存参数时同步回 AI 输入栏', async () => {
    const {
      loadScopedAIInputModelParams,
      saveAIVideoToolPreferences,
      saveScopedAIInputModelParams,
    } = await import('../ai-generation-preferences-service');

    saveScopedAIInputModelParams(
      'video',
      'kling_video',
      {
        duration: '5',
        size: '1280x720',
        model_name: 'kling-v1-6',
      },
      'provider-a::kling_video'
    );
    saveAIVideoToolPreferences({
      currentModel: 'kling_video',
      currentSelectionKey: 'provider-a::kling_video',
      extraParams: {
        model_name: 'kling-v3',
        klingAction2: 'text2video',
      },
      duration: '10',
      size: '1024x1024',
    });

    expect(
      loadScopedAIInputModelParams(
        'video',
        'kling_video',
        'provider-a::kling_video'
      )
    ).toMatchObject({
      duration: '10',
      size: '1024x1024',
      model_name: 'kling-v3',
      klingAction2: 'text2video',
    });
  });
});
