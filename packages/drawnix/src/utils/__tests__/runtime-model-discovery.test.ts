/* eslint-disable @typescript-eslint/no-empty-function -- settings listener mocks intentionally do nothing */
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('runtime-model-discovery', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  it('不会把图片模型钉到音频类型列表里', async () => {
    vi.doMock('../settings-manager', () => ({
      LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
      providerCatalogsSettings: {
        get: () => [
          {
            profileId: 'provider-image',
            discoveredAt: Date.now(),
            discoveredModels: [
              {
                id: 'gemini-3-pro-image-preview',
                label: 'Gemini Image',
                shortLabel: 'Gemini Image',
                shortCode: 'gmi',
                type: 'image',
                vendor: 'GEMINI',
              },
            ],
            selectedModelIds: ['gemini-3-pro-image-preview'],
          },
        ],
        addListener: () => {},
        removeListener: () => {},
        update: async () => {},
      },
      providerProfilesSettings: {
        get: () => [
          {
            id: 'provider-image',
            name: '图片供应商',
            enabled: true,
          },
        ],
        addListener: () => {},
        removeListener: () => {},
      },
      invocationPresetsSettings: {
        addListener: () => {},
        removeListener: () => {},
      },
      settingsManager: {
        getSetting: () => ({}),
        addListener: () => {},
        removeListener: () => {},
      },
    }));

    const { getPinnedSelectableModel } = await import(
      '../runtime-model-discovery'
    );

    expect(
      getPinnedSelectableModel('audio', 'gemini-3-pro-image-preview', {
        profileId: 'provider-image',
        modelId: 'gemini-3-pro-image-preview',
      })
    ).toBeNull();
  });

  it.each(['provider-video', 'legacy-default'])(
    '%s 已配置候选在无系统令牌时只包含实际勾选的模型',
    async (profileId) => {
      vi.doMock('../../services/tuzi-embedded-config', () => ({
        isTuziEmbeddedMode: () => true,
      }));
      vi.doMock('../../services/tuzi-token-auth', () => ({
        hasTuziSystemToken: () => false,
      }));
      const profiles = [
        {
          id: profileId,
          name: '视频供应商',
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'test-key',
          enabled: true,
          capabilities: {
            supportsModelsEndpoint: true,
          },
        },
        {
          id: 'provider-disabled',
          name: '已禁用供应商',
          enabled: false,
        },
      ];
      let handleProfileSettingsChange: (() => void) | undefined;
      vi.doMock('../settings-manager', () => ({
        LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
        providerCatalogsSettings: {
          get: () => [
            {
              profileId,
              discoveredAt: Date.now(),
              discoveredModels: [
                {
                  id: 'doubao-seedance-1-5-pro_1080p',
                  label: 'Seedance 1.5 Pro 1080p',
                  shortLabel: 'Seedance 1.5 Pro 1080p',
                  type: 'video',
                  vendor: 'DOUBAO',
                },
                {
                  id: 'doubao-seedance-2-0-260128',
                  label: 'Seedance 2.0',
                  shortLabel: 'Seedance 2.0',
                  type: 'video',
                  vendor: 'DOUBAO',
                },
              ],
              selectedModelIds: ['doubao-seedance-1-5-pro_1080p'],
            },
            {
              profileId: 'provider-disabled',
              discoveredAt: Date.now(),
              discoveredModels: [
                {
                  id: 'disabled-video-model',
                  label: 'Disabled video model',
                  shortLabel: 'Disabled video model',
                  type: 'video',
                  vendor: 'OTHER',
                },
              ],
              selectedModelIds: ['disabled-video-model'],
            },
          ],
          addListener: vi.fn(),
          removeListener: vi.fn(),
          update: vi.fn(async () => undefined),
        },
        providerProfilesSettings: {
          get: () => profiles,
          addListener: (listener: () => void) => {
            handleProfileSettingsChange = listener;
          },
          removeListener: vi.fn(),
        },
        invocationPresetsSettings: {
          addListener: vi.fn(),
          removeListener: vi.fn(),
        },
        settingsManager: {
          getSetting: () => ({}),
          addListener: vi.fn(),
          removeListener: vi.fn(),
        },
      }));

      const {
        getConfiguredSelectableModels,
        getProfilePreferredModels,
        getSelectableModels,
        runtimeModelDiscovery,
      } = await import('../runtime-model-discovery');

      expect(getSelectableModels('video').map((model) => model.id)).toEqual([
        'doubao-seedance-1-5-pro_1080p',
      ]);
      expect(
        getProfilePreferredModels(profileId, 'video').map((model) => model.id)
      ).toEqual(['doubao-seedance-1-5-pro_1080p']);
      expect(getSelectableModels('audio')).toEqual([]);
      expect(
        getConfiguredSelectableModels('video').map((model) => model.id)
      ).toEqual(['doubao-seedance-1-5-pro_1080p']);

      runtimeModelDiscovery.applySelection(profileId, [
        'doubao-seedance-2-0-260128',
      ]);

      expect(
        getConfiguredSelectableModels('video').map((model) => [
          model.sourceProfileId,
          model.id,
        ])
      ).toEqual([[profileId, 'doubao-seedance-2-0-260128']]);
      expect(getSelectableModels('video').map((model) => model.id)).toEqual([
        'doubao-seedance-2-0-260128',
      ]);

      profiles[0].enabled = false;
      handleProfileSettingsChange?.();

      expect(getConfiguredSelectableModels('video')).toEqual([]);
      expect(getSelectableModels('video').map((model) => model.id)).not.toContain(
        'veo3-fast-frames'
      );
      expect(runtimeModelDiscovery.getRevision()).toBeGreaterThan(0);
    }
  );

  it('主流最新静态模型可被初始选择器解析', async () => {
    const { getStaticModelConfig } = await import(
      '../../constants/model-config'
    );

    expect(getStaticModelConfig('gpt-5.1')?.type).toBe('text');
    expect(getStaticModelConfig('claude-sonnet-4-6')?.type).toBe('text');
    expect(getStaticModelConfig('seedream-v4')?.type).toBe('image');
    expect(getStaticModelConfig('veo3-fast-frames')?.type).toBe('video');
  });

  it('默认选择器隐藏旧 GPT 入口但仍可钉住历史选择', async () => {
    const { getPinnedSelectableModel, getSelectableModels } = await import(
      '../runtime-model-discovery'
    );

    const selectableIds = getSelectableModels('text').map((model) => model.id);
    expect(selectableIds.slice(0, 3)).toEqual([
      'gpt-5.6-sol',
      'gpt-5.6-terra',
      'gpt-5.6-luna',
    ]);
    expect(selectableIds).not.toContain('gpt-5.4');
    expect(selectableIds).not.toContain('gpt-5.2');
    expect(getPinnedSelectableModel('text', 'gpt-5.4')).toMatchObject({
      id: 'gpt-5.4',
      type: 'text',
    });
  });

  it.each(['gemini-nano-banana-2.1', 'gemini-nano-banana-3', 'flux-3.1-image'])('%s 保持图片分类并修正已保存的文本类别', async (modelId) => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      text: async () => JSON.stringify({ data: [{ id: modelId, category: '文本', supported_endpoint_types: ['google.generateContent'] }] }),
    })));
    vi.doMock('../settings-manager', () => ({
      LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
      providerCatalogsSettings: {
        get: () => [{ profileId: 'provider-banana', discoveredModels: [{ id: modelId, type: 'text', vendor: 'GEMINI' }], selectedModelIds: [modelId] }],
        addListener: () => {}, removeListener: () => {}, update: async () => {},
      },
      providerProfilesSettings: {
        get: () => [{ id: 'provider-banana', enabled: true, baseUrl: 'https://api.tu-zi.com', apiKey: 'test-key' }],
        addListener: () => {}, removeListener: () => {},
      },
      invocationPresetsSettings: { addListener: () => {}, removeListener: () => {} },
      settingsManager: { getSetting: () => ({}), addListener: () => {}, removeListener: () => {} },
    }));
    const { runtimeModelDiscovery, getConfiguredSelectableModels } = await import('../runtime-model-discovery');
    expect(getConfiguredSelectableModels('image')).toEqual([
      expect.objectContaining({
        id: modelId,
        label: modelId,
        shortLabel: modelId,
      }),
    ]);
    expect(getConfiguredSelectableModels('text').map(model => model.id)).not.toContain(modelId);
    const models = await runtimeModelDiscovery.discover('provider-banana', 'https://api.tu-zi.com', 'test-key');
    expect(models).toEqual([expect.objectContaining({
      id: modelId,
      label: modelId,
      shortLabel: modelId,
      type: 'image',
      supportsTools: false,
    })]);
  });

  it('模型广场只补充已鉴权型号的信息并移除旧型号', async () => {
    const fetchMock = vi.fn(async () => {
      return Response.json({ data: [{ id: 'gpt-image-2.5' }] });
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.doMock('../settings-manager', () => ({
      LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
      providerCatalogsSettings: {
        get: () => [
          {
            profileId: 'tuzi-token-default',
            discoveredModels: [
              { id: 'gpt-image-2.5-exact', type: 'image', vendor: 'GPT' },
            ],
            selectedModelIds: ['gpt-image-2.5-exact'],
          },
        ],
        addListener: () => {},
        removeListener: () => {},
        update: async () => {},
      },
      providerProfilesSettings: {
        get: () => [
          {
            id: 'tuzi-token-default',
            enabled: true,
            baseUrl: 'https://api.tu-zi.com/v1',
            apiKey: 'test-key',
          },
        ],
        addListener: () => {},
        removeListener: () => {},
      },
      invocationPresetsSettings: {
        addListener: () => {},
        removeListener: () => {},
      },
      settingsManager: {
        getSetting: () => ({}),
        addListener: () => {},
        removeListener: () => {},
      },
    }));

    const { runtimeModelDiscovery } = await import('../runtime-model-discovery');
    const models = await runtimeModelDiscovery.discover(
      'tuzi-token-default',
      'https://api.tu-zi.com/v1',
      'test-key',
      [],
      {
        loadModelMetadata: async () => [
          {
            id: 'gpt-image-2.5',
            description: '模型广场已配置',
            supported_endpoint_types: ['image-generation'],
          },
        ],
      }
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(models.map((model) => model.id)).toEqual(['gpt-image-2.5']);
    expect(
      runtimeModelDiscovery
        .getState('tuzi-token-default')
        .discoveredModels.map((model) => model.id)
    ).toEqual(['gpt-image-2.5']);
    expect(runtimeModelDiscovery.getPinnedSelectableModel(
      'image', 'gpt-image-2.5-exact',
      { profileId: 'tuzi-token-default', modelId: 'gpt-image-2.5-exact' }
    )).toBeNull();
    expect(runtimeModelDiscovery.getCatalogs(['tuzi-token-default'])[0].discoverySource)
      .toBe('models-endpoint');
  });

  it.each(['kling-4.5-preview', 'muse-video-2.0'])('keeps %s video identity for stale cached models and conflicting remote categories', async id => {
    const profileId = 'kling-preview';
    const baseUrl = 'https://api.tu-zi.com';
    const listeners = { addListener: vi.fn(), removeListener: vi.fn() };
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      text: async () => JSON.stringify({ data: [{ id, category: 'text', supported_endpoint_types: ['chat'] }] }),
    })));
    vi.doMock('../settings-manager', () => ({
      LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
      providerCatalogsSettings: {
        ...listeners, update: vi.fn(),
        get: () => [{ profileId, signature: 'https://api.tu-zi.com/v1::e063e9a9',
          discoveredModels: [{ id, label: id, type: 'text', vendor: 'OTHER' }], selectedModelIds: [id] }],
      },
      providerProfilesSettings: { ...listeners, get: () => [{ id: profileId, enabled: true, baseUrl, apiKey: 'test-key' }] },
      invocationPresetsSettings: listeners,
      settingsManager: { ...listeners, getSetting: () => ({}) },
    }));
    const { runtimeModelDiscovery, getConfiguredSelectableModels } = await import('../runtime-model-discovery');
    const expected = expect.objectContaining({ id, type: 'video', vendor: id === 'muse-video-2.0' ? 'OTHER' : 'KLING',
      videoDefaults: { duration: id === 'muse-video-2.0' ? '10' : '5', size: id === 'muse-video-2.0' ? '720p' : '1080p', aspectRatio: '16:9' } });
    expect(getConfiguredSelectableModels('video')).toEqual([expected]);
    expect(await runtimeModelDiscovery.discover(profileId, baseUrl, 'test-key')).toEqual([expected]);
  });

  it.each(['doubao-seedream-5-0-lite-260128', 'seedream-5.0'])(
    'refreshes cached %s metadata without changing the selected API identity', async (modelId) => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      text: async () => JSON.stringify({ data: [{ id: modelId, category: 'image', supported_endpoint_types: ['generate'] }] }),
    })));
    vi.doMock('../settings-manager', () => ({
      LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
      providerCatalogsSettings: {
        get: () => [{ profileId: 'provider-seedream', signature: 'https://api.tu-zi.com/v1::e063e9a9', discoveredModels: [{ id: modelId, label: modelId, type: 'image', vendor: 'OTHER' }], selectedModelIds: [modelId] }],
        addListener: () => {}, removeListener: () => {}, update: async () => {},
      },
      providerProfilesSettings: {
        get: () => [{ id: 'provider-seedream', enabled: true, baseUrl: 'https://api.tu-zi.com', apiKey: 'test-key' }],
        addListener: () => {}, removeListener: () => {},
      },
      invocationPresetsSettings: { addListener: () => {}, removeListener: () => {} },
      settingsManager: { getSetting: () => ({}), addListener: () => {}, removeListener: () => {} },
    }));
    const { runtimeModelDiscovery, getConfiguredSelectableModels } = await import('../runtime-model-discovery');
    const { getCompatibleParams } = await import('../../constants/model-config');
    expect(getConfiguredSelectableModels('image')).toEqual([
      expect.objectContaining({ id: modelId, sourceProfileId: 'provider-seedream', selectionKey: `provider-seedream::${modelId}`, vendor: 'DOUBAO' }),
    ]);
    expect(getCompatibleParams(modelId).find(param => param.id === 'seedream_quality')?.options?.map(option => option.value)).toEqual(['2k', '3k']);
    const models = await runtimeModelDiscovery.discover('provider-seedream', 'https://api.tu-zi.com', 'test-key');
    expect(models).toEqual([expect.objectContaining({ id: modelId, type: 'image', vendor: 'DOUBAO' })]);
    expect(getConfiguredSelectableModels('image').map(model => model.id)).toEqual([modelId]);
  });

  it('应用模型选择时会返回新增和移除增量', async () => {
    vi.doMock('../settings-manager', () => ({
      LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
      providerCatalogsSettings: {
        get: () => [
          {
            profileId: 'provider-text',
            discoveredAt: Date.now(),
            discoveredModels: [
              {
                id: 'model-a',
                label: 'Model A',
                shortLabel: 'Model A',
                type: 'text',
                vendor: 'OPENAI',
              },
              {
                id: 'model-b',
                label: 'Model B',
                shortLabel: 'Model B',
                type: 'text',
                vendor: 'OPENAI',
              },
              {
                id: 'model-c',
                label: 'Model C',
                shortLabel: 'Model C',
                type: 'text',
                vendor: 'OPENAI',
              },
            ],
            selectedModelIds: ['model-a', 'model-b'],
          },
        ],
        addListener: () => {},
        removeListener: () => {},
        update: async () => {},
      },
      providerProfilesSettings: {
        get: () => [
          {
            id: 'provider-text',
            name: '文本供应商',
            enabled: true,
          },
        ],
        addListener: () => {},
        removeListener: () => {},
      },
      invocationPresetsSettings: {
        addListener: () => {},
        removeListener: () => {},
      },
      settingsManager: {
        getSetting: () => ({}),
        addListener: () => {},
        removeListener: () => {},
      },
    }));

    const { runtimeModelDiscovery } = await import(
      '../runtime-model-discovery'
    );

    const result = runtimeModelDiscovery.applySelection('provider-text', [
      'model-b',
      'model-c',
    ]);

    expect(result.models.map((model) => model.id)).toEqual([
      'model-b',
      'model-c',
    ]);
    expect(result.addedModelIds).toEqual(['model-c']);
    expect(result.removedModelIds).toEqual(['model-a']);
  });

  it('加载旧目录时会刷新 HappyHorse 的供应商分类', async () => {
    vi.doMock('../settings-manager', () => ({
      LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
      providerCatalogsSettings: {
        get: () => [
          {
            profileId: 'provider-happyhorse',
            discoveredAt: Date.now(),
            discoveredModels: [
              {
                id: 'happyhorse-1.0-t2v',
                label: 'HappyHorse 1.0 T2V',
                shortLabel: 'HappyHorse 1.0 T2V',
                type: 'video',
                vendor: 'OTHER',
                tags: ['happyhorse'],
              },
            ],
            selectedModelIds: ['happyhorse-1.0-t2v'],
          },
        ],
        addListener: () => {},
        removeListener: () => {},
        update: async () => {},
      },
      providerProfilesSettings: {
        get: () => [
          {
            id: 'provider-happyhorse',
            name: 'HappyHorse',
            enabled: true,
          },
        ],
        addListener: () => {},
        removeListener: () => {},
      },
      invocationPresetsSettings: {
        addListener: () => {},
        removeListener: () => {},
      },
      settingsManager: {
        getSetting: () => ({}),
        addListener: () => {},
        removeListener: () => {},
      },
    }));

    const { runtimeModelDiscovery } = await import(
      '../runtime-model-discovery'
    );
    const state = runtimeModelDiscovery.getState('provider-happyhorse');

    expect(state.discoveredModels[0]).toMatchObject({
      id: 'happyhorse-1.0-t2v',
      type: 'video',
      vendor: 'HAPPYHORSE',
      sourceProfileId: 'provider-happyhorse',
    });
    expect(state.models[0]?.vendor).toBe('HAPPYHORSE');
  });

  it('运行时发现模型会识别 HappyHorse 供应商', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        text: async () =>
          JSON.stringify({
            data: [{ id: 'happyhorse-alpha-video', owned_by: 'happyhorse' }],
          }),
      }))
    );

    vi.doMock('../settings-manager', () => ({
      LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
      providerCatalogsSettings: {
        get: () => [],
        addListener: () => {},
        removeListener: () => {},
        update: async () => {},
      },
      providerProfilesSettings: {
        get: () => [
          {
            id: 'provider-happyhorse',
            name: 'HappyHorse',
            enabled: true,
          },
        ],
        addListener: () => {},
        removeListener: () => {},
      },
      invocationPresetsSettings: {
        addListener: () => {},
        removeListener: () => {},
      },
      settingsManager: {
        getSetting: () => ({}),
        addListener: () => {},
        removeListener: () => {},
      },
    }));

    const { runtimeModelDiscovery } = await import(
      '../runtime-model-discovery'
    );

    const models = await runtimeModelDiscovery.discover(
      'provider-happyhorse',
      'https://api.example.com/v1',
      'test-key'
    );

    expect(models[0]).toMatchObject({
      id: 'happyhorse-alpha-video',
      type: 'video',
      vendor: 'HAPPYHORSE',
    });
  });

  it('运行时发现 Omni Flash 系列会识别为 Gemini 供应商', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        text: async () =>
          JSON.stringify({
            data: [
              {
                id: 'omni-flash',
                owned_by: 'openai',
                supported_endpoint_types: ['videos.generate'],
              },
              {
                id: 'omni-flash-components',
                owned_by: 'openai',
                supported_endpoint_types: ['videos.generate'],
              },
            ],
          }),
      }))
    );

    vi.doMock('../settings-manager', () => ({
      LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
      providerCatalogsSettings: {
        get: () => [],
        addListener: () => {},
        removeListener: () => {},
        update: async () => {},
      },
      providerProfilesSettings: {
        get: () => [
          {
            id: 'provider-video',
            name: 'Video Provider',
            enabled: true,
          },
        ],
        addListener: () => {},
        removeListener: () => {},
      },
      invocationPresetsSettings: {
        addListener: () => {},
        removeListener: () => {},
      },
      settingsManager: {
        getSetting: () => ({}),
        addListener: () => {},
        removeListener: () => {},
      },
    }));

    const { runtimeModelDiscovery } = await import(
      '../runtime-model-discovery'
    );

    const models = await runtimeModelDiscovery.discover(
      'provider-video',
      'https://api.example.com/v1',
      'test-key'
    );

    expect(models.map((model) => model.vendor)).toEqual(['GEMINI', 'GEMINI']);
    expect(models.map((model) => model.type)).toEqual(['video', 'video']);
  });

  it('可添加自定义接口模型并在刷新远端模型后保留', async () => {
    const persistedCatalogs: unknown[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        text: async () =>
          JSON.stringify({
            data: [{ id: 'remote-image-model', category: '生图' }],
          }),
      }))
    );

    vi.doMock('../settings-manager', () => ({
      LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
      providerCatalogsSettings: {
        get: () => [
          {
            profileId: 'provider-custom',
            discoveredAt: Date.now(),
            discoveredModels: [],
            selectedModelIds: [],
            manualBindings: [],
          },
        ],
        addListener: () => {},
        removeListener: () => {},
        update: async (catalogs: unknown[]) => {
          persistedCatalogs.splice(0, persistedCatalogs.length, ...catalogs);
        },
      },
      providerProfilesSettings: {
        get: () => [
          {
            id: 'provider-custom',
            name: 'Custom Provider',
            enabled: true,
          },
        ],
        addListener: () => {},
        removeListener: () => {},
      },
      invocationPresetsSettings: {
        addListener: () => {},
        removeListener: () => {},
      },
      settingsManager: {
        getSetting: () => ({}),
        addListener: () => {},
        removeListener: () => {},
      },
    }));

    const { runtimeModelDiscovery } = await import(
      '../runtime-model-discovery'
    );

    runtimeModelDiscovery.addManualModel('provider-custom', {
      id: 'custom-gpt-image',
      type: 'image',
      label: 'Custom GPT Image',
      invocation: {
        protocol: 'openai.images.edits',
        requestSchema: 'tuzi.image.gpt-edit-json',
        responseSchema: 'openai.image.data',
        submitPath: '/images/edits',
      },
    });
    runtimeModelDiscovery.addManualModel('provider-custom', {
      id: 'custom-chat-model',
      type: 'text',
      invocation: {
        protocol: 'openai.chat.completions',
        requestSchema: 'openai.chat.messages',
        responseSchema: 'openai.chat.choices',
        submitPath: '/chat/completions',
      },
    });
    runtimeModelDiscovery.addManualModel('provider-custom', {
      id: 'custom-video-model',
      type: 'video',
      invocation: {
        protocol: 'openai.async.video',
        requestSchema: 'openai.video.form-input-reference',
        responseSchema: 'openai.async.task',
        submitPath: '/videos',
        pollPathTemplate: '/videos/{taskId}',
      },
    });
    runtimeModelDiscovery.addManualModel('provider-custom', {
      id: 'custom-audio-model',
      type: 'audio',
      invocation: {
        protocol: 'tuzi.suno.music',
        requestSchema: 'tuzi.suno.music.submit',
        responseSchema: 'tuzi.suno.task',
        submitPath: '/suno/submit/music',
        pollPathTemplate: '/suno/fetch/{taskId}',
        baseUrlStrategy: 'trim-v1',
      },
    });

    expect(runtimeModelDiscovery.getState('provider-custom')).toMatchObject({
      selectedModelIds: [
        'custom-gpt-image',
        'custom-chat-model',
        'custom-video-model',
        'custom-audio-model',
      ],
      manualBindings: [
        {
          modelId: 'custom-gpt-image',
          source: 'manual',
          requestSchema: 'tuzi.image.gpt-edit-json',
          submitPath: '/images/edits',
        },
        {
          modelId: 'custom-chat-model',
          operation: 'text',
          requestSchema: 'openai.chat.messages',
          submitPath: '/chat/completions',
        },
        {
          modelId: 'custom-video-model',
          operation: 'video',
          requestSchema: 'openai.video.form-input-reference',
          pollPathTemplate: '/videos/{taskId}',
        },
        {
          modelId: 'custom-audio-model',
          operation: 'audio',
          requestSchema: 'tuzi.suno.music.submit',
          baseUrlStrategy: 'trim-v1',
        },
      ],
    });
    expect(persistedCatalogs[0]).toMatchObject({
      manualBindings: expect.arrayContaining([
        expect.objectContaining({
          modelId: 'custom-gpt-image',
          source: 'manual',
        }),
        expect.objectContaining({
          modelId: 'custom-chat-model',
          operation: 'text',
        }),
        expect.objectContaining({
          modelId: 'custom-video-model',
          operation: 'video',
        }),
        expect.objectContaining({
          modelId: 'custom-audio-model',
          operation: 'audio',
        }),
      ]),
    });

    await runtimeModelDiscovery.discover(
      'provider-custom',
      'https://api.example.com/v1',
      'test-key'
    );

    const state = runtimeModelDiscovery.getState('provider-custom');
    expect(state.discoveredModels.map((model) => model.id)).toContain(
      'custom-gpt-image'
    );
    expect(state.selectedModelIds).toContain('custom-gpt-image');
    expect(state.selectedModelIds).toContain('custom-chat-model');
    expect(state.selectedModelIds).toContain('custom-video-model');
    expect(state.selectedModelIds).toContain('custom-audio-model');
    expect(state.manualBindings).toHaveLength(4);
  });

  it('拒绝同一供应商下同 ID 的不同类型手动模型', async () => {
    vi.doMock('../settings-manager', () => ({
      LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
      providerCatalogsSettings: {
        get: () => [
          {
            profileId: 'provider-custom',
            discoveredAt: Date.now(),
            discoveredModels: [],
            selectedModelIds: [],
            manualBindings: [],
          },
        ],
        addListener: () => {},
        removeListener: () => {},
        update: async () => {},
      },
      providerProfilesSettings: {
        get: () => [
          {
            id: 'provider-custom',
            name: 'Custom Provider',
            enabled: true,
          },
        ],
        addListener: () => {},
        removeListener: () => {},
      },
      invocationPresetsSettings: {
        addListener: () => {},
        removeListener: () => {},
      },
      settingsManager: {
        getSetting: () => ({}),
        addListener: () => {},
        removeListener: () => {},
      },
    }));

    const { runtimeModelDiscovery } = await import(
      '../runtime-model-discovery'
    );

    runtimeModelDiscovery.addManualModel('provider-custom', {
      id: 'custom-model',
      type: 'image',
      invocation: {
        protocol: 'openai.images.edits',
        requestSchema: 'openai.image.gpt-edit-form',
        responseSchema: 'openai.image.data',
        submitPath: '/images/edits',
      },
    });

    expect(() =>
      runtimeModelDiscovery.addManualModel('provider-custom', {
        id: 'custom-model',
        type: 'text',
        invocation: {
          protocol: 'openai.chat.completions',
          requestSchema: 'openai.chat.messages',
          responseSchema: 'openai.chat.choices',
          submitPath: '/chat/completions',
        },
      })
    ).toThrow('同一供应商下模型 ID 已作为图片模型存在');
  });

  it('主端点浏览器 fetch 失败时会尝试 tuzi-api 候选端点获取模型', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === 'https://apisz.ourzhishi.top/v1/models') {
        throw new TypeError('Failed to fetch');
      }

      if (
        url === 'https://api.tu-zi.com/v1/models' ||
        url === 'http://localhost:3000/__opentu_tuzi_proxy__/api/v1/models'
      ) {
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              data: [
                {
                  id: 'gpt-image-2',
                  owned_by: 'openai',
                  category: '生图',
                },
                ...[
                  'gpt-image-2.5-1k',
                  'gpt-image-2.5',
                  'gpt-image-2.5-vip',
                  'gpt-image-2.5-sunburst',
                  'gpt-image-2.5-flare',
                ].map((id) => ({
                  id,
                  owned_by: 'openai',
                  category: '文本',
                })),
              ],
            }),
        };
      }

      throw new Error(`Unexpected url: ${url}`);
    });

    vi.stubGlobal('fetch', fetchMock);

    vi.doMock('../settings-manager', () => ({
      LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
      providerCatalogsSettings: {
        get: () => [],
        addListener: () => {},
        removeListener: () => {},
        update: async () => {},
      },
      providerProfilesSettings: {
        get: () => [
          {
            id: 'provider-tuzi',
            name: 'Tuzi',
            enabled: true,
          },
        ],
        addListener: () => {},
        removeListener: () => {},
      },
      invocationPresetsSettings: {
        addListener: () => {},
        removeListener: () => {},
      },
      settingsManager: {
        getSetting: () => ({}),
        addListener: () => {},
        removeListener: () => {},
      },
    }));

    const { runtimeModelDiscovery } = await import(
      '../runtime-model-discovery'
    );

    const models = await runtimeModelDiscovery.discover(
      'provider-tuzi',
      'https://apisz.ourzhishi.top/v1',
      'test-key',
      ['https://api.tu-zi.com']
    );

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://apisz.ourzhishi.top/v1/models',
      expect.any(Object)
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'http://localhost:3000/__opentu_tuzi_proxy__/api/v1/models',
      expect.any(Object)
    );
    expect(models[0]).toMatchObject({
      id: 'gpt-image-2',
      type: 'image',
    });
    for (const modelId of [
      'gpt-image-2.5-1k',
      'gpt-image-2.5',
      'gpt-image-2.5-vip',
      'gpt-image-2.5-sunburst',
      'gpt-image-2.5-flare',
    ]) {
      expect(models.find((model) => model.id === modelId)).toMatchObject({
        type: 'image',
      });
    }
  });

  it.each([
    ['provider-tuzi', '/__opentu_tuzi_proxy__/api'],
    ['tuzi-managed-default', '/__opentu_tuzi_session__'],
  ])(
    'keeps %s model credentials on their own API route',
    async (profileId, proxyPath) => {
      vi.stubGlobal('window', {
        location: {
          origin: 'http://127.0.0.1:7200',
          href: 'http://127.0.0.1:7200/',
        },
      });
      const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
        expect(url).toBe(`http://127.0.0.1:7200${proxyPath}/v1/models`);
        expect(options?.cache).toBe('no-store');
        expect(options?.headers).toMatchObject({
          'Cache-Control': 'no-cache',
        });
        return {
          ok: false,
          status: 401,
          text: async () =>
            JSON.stringify({
              error: { message: '无效的令牌' },
            }),
        };
      });
      vi.stubGlobal('fetch', fetchMock);

      vi.doMock('../settings-manager', () => ({
        LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
        providerCatalogsSettings: {
          get: () => [],
          addListener: () => {},
          removeListener: () => {},
          update: async () => {},
        },
        providerProfilesSettings: {
          get: () => [],
          addListener: () => {},
          removeListener: () => {},
        },
        invocationPresetsSettings: {
          addListener: () => {},
          removeListener: () => {},
        },
        settingsManager: {
          getSetting: () => ({}),
          addListener: () => {},
          removeListener: () => {},
        },
      }));

      const { runtimeModelDiscovery } = await import(
        '../runtime-model-discovery'
      );

      await expect(
        runtimeModelDiscovery.discover(
          profileId,
          'https://api.tu-zi.com/v1',
          'invalid-key'
        )
      ).rejects.toThrow('无效的令牌');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it('不会把 OpenAI 自有 omni 模型误归类为 Gemini', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        text: async () =>
          JSON.stringify({
            data: [
              {
                id: 'omni-moderation-latest',
                owned_by: 'openai',
                supported_endpoint_types: ['moderations'],
              },
            ],
          }),
      }))
    );

    vi.doMock('../settings-manager', () => ({
      LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
      providerCatalogsSettings: {
        get: () => [],
        addListener: () => {},
        removeListener: () => {},
        update: async () => {},
      },
      providerProfilesSettings: {
        get: () => [
          {
            id: 'provider-openai',
            name: 'OpenAI',
            enabled: true,
          },
        ],
        addListener: () => {},
        removeListener: () => {},
      },
      invocationPresetsSettings: {
        addListener: () => {},
        removeListener: () => {},
      },
      settingsManager: {
        getSetting: () => ({}),
        addListener: () => {},
        removeListener: () => {},
      },
    }));

    const { runtimeModelDiscovery } = await import(
      '../runtime-model-discovery'
    );

    const models = await runtimeModelDiscovery.discover(
      'provider-openai',
      'https://api.example.com/v1',
      'test-key'
    );

    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      id: 'omni-moderation-latest',
      vendor: 'GPT',
    });
  });

  it('外部取消模型发现时保留 AbortError', async () => {
    let requestSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        requestSignal = init?.signal || undefined;
        return new Promise((_resolve, reject) => {
          requestSignal?.addEventListener(
            'abort',
            () => {
              const error = new Error('aborted');
              error.name = 'AbortError';
              reject(error);
            },
            { once: true }
          );
        });
      })
    );
    vi.doMock('../settings-manager', () => ({
      LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
      providerCatalogsSettings: {
        get: () => [],
        addListener: () => {},
        removeListener: () => {},
        update: async () => {},
      },
      providerProfilesSettings: {
        get: () => [],
        addListener: () => {},
        removeListener: () => {},
      },
      invocationPresetsSettings: {
        addListener: () => {},
        removeListener: () => {},
      },
      settingsManager: {
        getSetting: () => ({}),
        addListener: () => {},
        removeListener: () => {},
      },
    }));

    const { runtimeModelDiscovery } = await import(
      '../runtime-model-discovery'
    );
    const controller = new AbortController();
    const discovery = runtimeModelDiscovery.discover(
      'provider-abort',
      'https://api.example.com/v1',
      'test-key',
      [],
      controller.signal
    );

    controller.abort();

    await expect(discovery).rejects.toMatchObject({ name: 'AbortError' });
    expect(requestSignal?.aborted).toBe(true);
  });

  it('优先按接口 category 分类模型', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        text: async () =>
          JSON.stringify({
            data: [
              {
                id: 'gpt-4o-image-async',
                owned_by: 'openai',
                category: '生图',
                supported_endpoint_types: [
                  'OpenAI-Chat',
                  'edit',
                  'generate',
                  'openai-video',
                ],
              },
              {
                id: 'research-video-preview',
                owned_by: 'openai',
                category: '文本',
                supported_endpoint_types: ['openai-video'],
              },
            ],
          }),
      }))
    );

    vi.doMock('../settings-manager', () => ({
      LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
      providerCatalogsSettings: {
        get: () => [],
        addListener: () => {},
        removeListener: () => {},
        update: async () => {},
      },
      providerProfilesSettings: {
        get: () => [
          {
            id: 'provider-openai',
            name: 'OpenAI',
            enabled: true,
          },
        ],
        addListener: () => {},
        removeListener: () => {},
      },
      invocationPresetsSettings: {
        addListener: () => {},
        removeListener: () => {},
      },
      settingsManager: {
        getSetting: () => ({}),
        addListener: () => {},
        removeListener: () => {},
      },
    }));

    const { runtimeModelDiscovery } = await import(
      '../runtime-model-discovery'
    );

    const models = await runtimeModelDiscovery.discover(
      'provider-openai',
      'https://api.example.com/v1',
      'test-key'
    );

    expect(models).toHaveLength(2);
    expect(
      models.find((model) => model.id === 'gpt-4o-image-async')
    ).toMatchObject({
      type: 'image',
      vendor: 'GPT',
    });
    expect(
      models.find((model) => model.id === 'research-video-preview')
    ).toMatchObject({
      type: 'text',
      vendor: 'GPT',
    });
  });
});

describe('Tuzi ordinary token discovery authorization', () => {
  it('discovers manual provider models without account verification', async () => {
    vi.resetModules();
    vi.unstubAllGlobals();
    const verified = false;
    const profile = {
      id: 'ordinary',
      name: 'Old name',
      enabled: true,
      baseUrl: 'https://api.tu-zi.com/v1',
      apiKey: 'sk-old',
    };
    vi.doMock('../settings-manager', () => ({
      LEGACY_DEFAULT_PROVIDER_PROFILE_ID: 'legacy-default',
      providerProfilesSettings: {
        get: () => [profile],
        addListener: () => {},
        removeListener: () => {},
      },
      providerCatalogsSettings: {
        get: () => [],
        addListener: () => {},
        removeListener: () => {},
        update: async () => {},
      },
      invocationPresetsSettings: {
        addListener: () => {},
        removeListener: () => {},
      },
      settingsManager: {
        getSetting: () => ({}),
        addListener: () => {},
        removeListener: () => {},
      },
    }));
    vi.doMock('../../services/tuzi-embedded-config', () => ({
      isTuziEmbeddedMode: () => true,
    }));
    vi.doMock('../../services/tuzi-provider-reuse-state', () => ({
      isCurrentTuziEndpoint: () => true,
      isVerifiedTuziProvider: () => verified,
      TUZI_PROVIDER_REUSE_EVENT: 'reuse',
    }));
    vi.doMock('../../services/tuzi-postmessage-bridge', () => ({
      requestTuziParentContext: async () => null,
      TUZI_BRIDGE_EVENT: 'bridge',
    }));
    vi.doMock('../../services/tuzi-token-auth', () => ({
      hasTuziSystemToken: () => true,
    }));
    const fetcher = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: [{ id: 'gpt-image-1' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetcher);
    const { runtimeModelDiscovery } = await import(
      '../runtime-model-discovery'
    );
    const models = await runtimeModelDiscovery.discover(
      'ordinary',
      profile.baseUrl,
      profile.apiKey
    );
    expect(models).toHaveLength(1);
    expect(fetcher).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
