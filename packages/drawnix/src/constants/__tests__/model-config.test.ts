import { afterEach, describe, expect, it } from 'vitest';
import {
  clearRuntimeModelConfigs,
  getCompatibleParams,
  getStaticModelsByType,
  getSizeOptionsForModel,
  getStaticModelConfig,
  getModelConfig,
  ModelVendor,
  setRuntimeModelConfigs,
  isGPTImage2ModelId,
  isGPTImage25ModelId,
} from '../model-config';
import { getVideoModelConfig } from '../video-model-config';

describe('model-config image size options', () => {
  it('exposes Suno v6 versions and defaults to balanced v6', () => {
    const mv = getCompatibleParams('suno_music').find((param) => param.id === 'mv');
    expect(mv?.defaultValue).toBe('chirp-v6');
    expect(mv?.options).toEqual([
      { value: 'chirp-v6', label: 'v6（默认，均衡）' },
      { value: 'chirp-v6-wild', label: 'v6 Wild（风格更奔放）' },
      { value: 'chirp-v6-mini', label: 'v6 Mini（更快）' },
      { value: 'chirp-v6-1', label: 'v6.1' },
    ]);
  });

  it.each(['doubao-seedance-2-6-261215', 'doubao-seedance-2-6-flash-261215'])(
    'exposes verified Seedance 2.6 options for %s',
    (id) => {
      expect(getStaticModelConfig(id)).toMatchObject({ type: 'video', videoDefaults: { duration: '8' } });
      const params = getCompatibleParams(id);
      expect(params.find(({ id: paramId }) => paramId === 'duration')?.options?.map(({ value }) => value))
        .toEqual(Array.from({ length: 27 }, (_, index) => String(index + 4)));
      expect(params.find(({ id: paramId }) => paramId === 'ratio')?.options?.map(({ value }) => value))
        .toEqual(['16:9', '1:1', '9:16']);
      expect(params.map((param) => param.id).sort()).toEqual(['duration', 'ratio', 'size', 'watermark']);
      const config = getVideoModelConfig(id);
      expect(config).toMatchObject({ id, defaultDuration: '8', defaultSize: '720p', imageUpload: { maxCount: 1 } });
      const sizes = id.includes('flash') ? ['1080p', '720p', '480p'] : ['1080p', '720p'];
      expect(config.sizeOptions.map(({ value }) => value)).toEqual(sizes);
      expect(params.find(param => param.id === 'size')?.options?.map(option => option.value)).toEqual(sizes);
      expect(config.durationOptions).toEqual(params.find(param => param.id === 'duration')?.options);
    }
  );

  it('exposes four Nano Banana 3 resolutions and the extended aspect ratios', () => {
    const id = 'gemini-nano-banana-3';
    expect(getStaticModelConfig(id)).toMatchObject({ shortCode: 'nb3', type: 'image' });
    const params = getCompatibleParams(id);
    expect(params.find(p => p.id === 'imageSize')?.options?.map(o => o.value)).toEqual(['1K', '2K', '4K', '8K']);
    expect(params.find(p => p.id === 'imageSize')?.defaultValue).toBe('1K');
    expect(getSizeOptionsForModel(id)).toEqual(getSizeOptionsForModel('gemini-nano-banana-2.1'));
    expect(params.some(p => p.id === 'thinking')).toBe(false);
    expect(getCompatibleParams('gemini-nano-banana-2.1').some(p => p.id === 'imageSize')).toBe(false);
  });

  it('exposes Nano Banana 2.1 supported ratios, tiers and isolated Thinking', () => {
    expect(getStaticModelConfig('gemini-nano-banana-2.1')).toMatchObject({
      shortCode: 'nb21', type: 'image', vendor: ModelVendor.GEMINI,
    });
    const params = getCompatibleParams('gemini-nano-banana-2.1');
    expect(params.filter(param => param.id === 'size')).toHaveLength(1);
    expect(getSizeOptionsForModel('gemini-nano-banana-2.1').map(option => option.value)).toEqual([
      'auto', '1x1', '1x4', '4x1', '1x8', '8x1', '16x9', '9x16',
      '3x2', '2x3', '4x3', '3x4', '5x4', '4x5', '21x9',
    ]);
    expect(params.find(param => param.id === 'quality')?.options?.map(option => option.value))
      .toEqual(['1k', '2k', '4k']);
    expect(params.find(param => param.id === 'thinking')).toMatchObject({
      defaultValue: 'medium',
      options: [
        { value: 'minimal', label: '最小' },
        { value: 'medium', label: '标准' },
        { value: 'high', label: '高' },
      ],
    });
    for (const id of ['gemini-3.1-flash-image-preview', 'gemini-3-pro-image-preview', 'gpt-image-2']) {
      expect(getCompatibleParams(id).some(param => param.id === 'thinking')).toBe(false);
    }
  });

  it.each([
    'gemini-2.0-flash-preview-image-generation',
    'gemini-3.1-flash-lite-image',
    'nano-banana-2-2k',
    'nano-banana-2-4k',
    'nano-banana-pro-4k',
    'nano-banana-pro-4k-vip',
  ])('%s exposes Gemini image ratios when discovered at runtime', (modelId) => {
    setRuntimeModelConfigs([
      {
        id: modelId,
        label: modelId,
        type: 'image',
        vendor: ModelVendor.GEMINI,
        tags: ['runtime'],
      },
    ]);

    expect(getSizeOptionsForModel(modelId).map((option) => option.value)).toEqual([
      'auto', '1x1', '16x9', '9x16', '3x2', '2x3', '4x3', '3x4', '5x4',
      '4x5', '21x9',
    ]);
  });

  it('does not add Gemini image ratios to non-Gemini runtime image models', () => {
    setRuntimeModelConfigs([
      {
        id: 'custom-image-model',
        label: 'custom-image-model',
        type: 'image',
        vendor: ModelVendor.OTHER,
        tags: ['runtime'],
      },
    ]);

    expect(getSizeOptionsForModel('custom-image-model')).toEqual([]);
  });

  it.each([
    'gpt-image-2.5-1k',
    'gpt-image-2.5', 'gpt-image-2.5-vip',
    'gpt-image-2.5-sunburst', 'gpt-image-2.5-flare',
  ])('%s exposes background controls', (modelId) => {
    expect(getCompatibleParams(modelId).filter((param) => param.id === 'background'))
      .toEqual([expect.objectContaining({
        defaultValue: 'auto',
        options: [
          { value: 'auto', label: '自动' },
          { value: 'transparent', label: '透明' },
          { value: 'opaque', label: '不透明' },
        ],
      })]);
  });

  it.each(['gpt-image-2', 'gpt-image-2-vip', 'gpt-image2', 'gpt-image2-vip',
    'gpt-image-2-1k', 'gpt-image-2-pro', 'gpt-image-2-preview', 'image-2', 'image2'])(
    '%s exposes only supported background values', (modelId) => {
      setRuntimeModelConfigs([{ id: modelId, label: modelId, type: 'image', vendor: ModelVendor.GPT }]);
      const backgrounds = getCompatibleParams(modelId).filter((param) => param.id === 'background');
      expect(backgrounds).toHaveLength(1);
      expect(backgrounds[0].options?.map((option) => option.value)).toEqual(['auto', 'opaque']);
    }
  );

  it.each(['gpt-image-2-pro', 'gpt-image2-fast', 'gpt-image-2-preview'])(
    '%s treats Image 2 variants as opaque-only', (modelId) => {
      expect(isGPTImage2ModelId(modelId)).toBe(true);
      expect(isGPTImage25ModelId(modelId)).toBe(false);
    }
  );

  it.each(['gpt-image-2.5-custom', 'image-2.5-vip'])(
    '%s keeps transparent controls separate from Image 2', (modelId) => {
      setRuntimeModelConfigs([{ id: modelId, label: modelId, type: 'image', vendor: ModelVendor.GPT }]);
      expect(isGPTImage2ModelId(modelId)).toBe(false);
      expect(getCompatibleParams(modelId).find((param) => param.id === 'background')?.options)
        .toContainEqual({ value: 'transparent', label: '透明' });
    }
  );

  it.each(['gemini-3.1-flash-image-preview', 'doubao-seedream-4-5-251128', 'mj-imagine'])(
    '%s does not expose GPT background controls', (modelId) => {
      expect(getCompatibleParams(modelId).some((param) => param.id === 'background')).toBe(false);
    }
  );

  afterEach(() => {
    clearRuntimeModelConfigs();
  });

  it('为 gpt-image-2 系列暴露扩展比例', () => {
    const expected = [
      'auto',
      '1x1',
      '2x3',
      '3x2',
      '3x4',
      '4x3',
      '4x5',
      '5x4',
      '9x16',
      '16x9',
      '21x9',
    ];

    expect(
      getSizeOptionsForModel('gpt-image-2').map((option) => option.value)
    ).toEqual(expected);
    expect(
      getSizeOptionsForModel('gpt-image-2-vip').map((option) => option.value)
    ).toEqual(expected);

    for (const modelId of [
      'gpt-image-2.5',
      'gpt-image-2.5-vip',
      'gpt-image-2.5-sunburst',
      'gpt-image-2.5-flare',
    ]) {
      expect(getStaticModelConfig(modelId)).toMatchObject({
        id: modelId,
        type: 'image',
        vendor: ModelVendor.GPT,
      });
      expect(
        getSizeOptionsForModel(modelId).map((option) => option.value)
      ).toEqual(expected);
    }

    for (const modelId of ['gpt-image2-vip', 'gpt-image2']) {
      setRuntimeModelConfigs([
        {
          id: modelId,
          label: modelId,
          type: 'image',
          vendor: ModelVendor.GPT,
        },
      ]);

      expect(
        getSizeOptionsForModel(modelId).map((option) => option.value)
      ).toEqual(expected);
    }
  });

  it('为 gpt-image-2 暴露分辨率和官方画质参数', () => {
    const params = getCompatibleParams('gpt-image-2');
    const qualityParams = params.filter((param) => param.id === 'quality');

    expect(
      params
        .find((param) => param.id === 'resolution')
        ?.options?.map((option) => option.value)
    ).toEqual(['1k', '2k', '4k']);
    expect(qualityParams).toHaveLength(1);
    expect(qualityParams[0]?.options?.map((option) => option.value)).toEqual([
      'auto',
      'low',
      'medium',
      'high',
    ]);
  });

  it.each([
    'gpt-image-2.5-1k',
    'gpt-image-2.5',
    'gpt-image-2.5-vip',
    'gpt-image-2.5-sunburst',
    'gpt-image-2.5-flare',
  ])('为 %s 暴露可选的高级输出参数', (modelId) => {
    const advancedParams = getCompatibleParams(modelId).filter(
      (param) => param.advanced
    );

    expect(advancedParams.map((param) => param.id)).toEqual([
      'output_format',
      'output_compression',
      'moderation',
      'user',
    ]);
    expect(
      advancedParams.every((param) => param.defaultValue === undefined)
    ).toBe(true);
    expect(
      advancedParams.find((param) => param.id === 'output_format')?.options
    ).toEqual([
        { value: 'png', label: 'PNG' },
        { value: 'jpeg', label: 'JPEG' },
        { value: 'webp', label: 'WebP' },
    ]);
    expect(
      advancedParams.find((param) => param.id === 'output_compression')
    ).toMatchObject({ valueType: 'number', min: 0, max: 100, integer: true });
    expect(
      advancedParams.find((param) => param.id === 'moderation')?.options
        ?.map((option) => option.value)
    ).toEqual(['auto', 'low']);
    expect(
      advancedParams.find((param) => param.id === 'user')?.valueType
    ).toBe('string');
  });

  it.each([
    'gpt-image-2',
    'gpt-image-2-vip',
    'gemini-3.1-flash-image-preview',
    'doubao-seedream-5-0-260128',
    'mj-imagine',
  ])('不向 %s 暴露 GPT 高级输出参数', (modelId) => {
    const paramIds = getCompatibleParams(modelId).map((param) => param.id);
    for (const paramId of [
      'output_format', 'output_compression', 'moderation', 'user',
    ]) {
      expect(paramIds).not.toContain(paramId);
    }
  });

  it.each([
    ['nano-banana', 'gemini-2.5-flash-image'],
    ['nano-banana-2', 'gemini-3.1-flash-image-preview'],
    ['gemini-3.1-flash-image', 'gemini-3.1-flash-image-preview'],
    ['gemini-3-pro-image', 'gemini-3-pro-image-preview'],
  ])('为精确别名 %s 复用 %s 参数并保留模型 ID', (modelId, sourceModelId) => {
    const sourceParams = getCompatibleParams(sourceModelId);
    const params = getCompatibleParams(modelId);

    expect(getModelConfig(modelId)).toMatchObject({
      id: modelId,
      label: modelId,
      type: 'image',
      vendor: ModelVendor.GEMINI,
    });
    expect(params).toEqual(sourceParams);
    expect(getSizeOptionsForModel(modelId)).toEqual(
      getSizeOptionsForModel(sourceModelId)
    );
    expect(
      getStaticModelsByType('image').some((model) => model.id === modelId)
    ).toBe(false);

    setRuntimeModelConfigs([
      {
        id: modelId,
        label: 'Provider alias',
        type: 'image',
        vendor: ModelVendor.OTHER,
        sourceProfileId: 'provider',
        selectionKey: `provider::${modelId}`,
      },
    ]);
    expect(getCompatibleParams(modelId)).toEqual(sourceParams);
    expect(getModelConfig(modelId)).toMatchObject({
      id: modelId,
      sourceProfileId: 'provider',
      selectionKey: `provider::${modelId}`,
    });
  });

  it.each([
    'nano-banana-20', 'nano-banana-2-custom', 'gemini-3.1-flash-image-custom',
  ])(
    '不将未知近似名称 %s 当作已确认别名',
    (modelId) => {
      expect(getStaticModelConfig(modelId)).toBeUndefined();
      expect(getCompatibleParams(modelId)).toEqual([]);
    }
  );

  it.each(['doubao-seedream-5-0-lite-260128', 'seedream-5.0'])(
    'gives %s its size and quality contract without rewriting identity', (id) => {
    const sourceId = 'doubao-seedream-5-0-260128';
    expect(getStaticModelConfig(id)).toMatchObject({
      id,
      type: 'image',
      vendor: ModelVendor.DOUBAO,
      shortCode: 'sd5',
      tags: ['seedream'],
    });
    if (id === 'seedream-5.0') {
      expect(getStaticModelConfig(id)?.description).not.toMatch(/lite/i);
    }
    expect(getCompatibleParams(id)).toEqual(getCompatibleParams(sourceId));
    expect(getCompatibleParams(id).map(param => param.id)).toEqual(['size', 'seedream_quality']);
    expect(getCompatibleParams(id).find(param => param.id === 'seedream_quality')?.options?.map(option => option.value))
      .toEqual(['2k', '3k']);
    expect(getStaticModelsByType('image').some(model => model.id === id)).toBe(false);

    setRuntimeModelConfigs([{
      id, label: 'Tuzi Seedream', type: 'image', vendor: ModelVendor.DOUBAO,
      sourceProfileId: 'tuzi', selectionKey: `tuzi::${id}`,
    }]);
    expect(getCompatibleParams(id)).toEqual(getCompatibleParams(sourceId));
    expect(getModelConfig(id)).toMatchObject({ id, sourceProfileId: 'tuzi', selectionKey: `tuzi::${id}` });
    for (const unknownId of ['doubao-seedream-5-0-lite-260128-custom', 'doubao-seedream-5-0-lite-260129', 'seedream-5.0-custom', 'seedream-5.0-pro']) {
      expect(getStaticModelConfig(unknownId)).toBeUndefined();
      expect(getCompatibleParams(unknownId)).toEqual([]);
    }
  });

  it('为 Seedream 5.5 暴露独立分辨率、比例、透明背景和输出格式参数', () => {
    const modelId = 'doubao-seedream-5-5-261028';
    expect(getStaticModelConfig(modelId)).toMatchObject({
      id: modelId,
      label: 'Seedream 5.5',
      type: 'image',
      vendor: ModelVendor.DOUBAO,
      tags: ['seedream', 'new'],
    });

    const params = getCompatibleParams(modelId);
    expect(params.filter((param) => param.id === 'size')).toHaveLength(1);
    expect(getSizeOptionsForModel(modelId).map((option) => option.value)).toEqual([
      '1K', '1.5K', '2K',
    ]);
    expect(params.find((param) => param.id === 'aspect_ratio')).toMatchObject({
      defaultValue: '1x1',
      options: ['1x1', '16x9', '9x16', '3x2', '2x3', '4x3', '3x4', '21x9']
        .map((value) => expect.objectContaining({ value })),
    });
    expect(params.find((param) => param.id === 'background')?.options?.map((option) => option.value))
      .toEqual(['auto', 'transparent', 'opaque']);
    expect(params.find((param) => param.id === 'output_format')?.options?.map((option) => option.value))
      .toEqual(['png', 'jpeg']);
    expect(params.filter((param) => param.id === 'watermark')).toEqual([
      expect.objectContaining({
        defaultValue: 'false',
        options: [
          { value: 'false', label: '无水印' },
          { value: 'true', label: '有水印' },
        ],
      }),
    ]);
  });


  it.each(['gpt-image-2.5', 'gpt-image-2.5-sunburst', 'gpt-image-2.5-flare'])(
    '为 %s 暴露分辨率与最高到 xhigh 的画质选项',
    (modelId) => {
      const params = getCompatibleParams(modelId);

      expect(
        params
          .find((param) => param.id === 'resolution')
          ?.options?.map((option) => option.value)
      ).toEqual(['auto', '1k', '2k', '4k']);
      expect(
        params.find((param) => param.id === 'resolution')?.options
      ).toEqual([
        { value: 'auto', label: '自动' },
        { value: '1k', label: '1K' },
        { value: '2k', label: '2K' },
        { value: '4k', label: '4K' },
      ]);
      expect(
        params
          .find((param) => param.id === 'quality')
          ?.options?.map((option) => option.value)
      ).toEqual(['auto', 'low', 'medium', 'high', 'xhigh']);
    }
  );

  it('为 GPT Image 2.5 VIP 提供分辨率与超高清画质档位', () => {
    const params = getCompatibleParams('gpt-image-2.5-vip');
    expect(
      params
        .find((param) => param.id === 'resolution')
        ?.options?.map((option) => option.value)
    ).toEqual(['auto', '1k', '2k', '4k']);
    expect(
      params
        .find((param) => param.id === 'quality')
        ?.options?.map((option) => option.value)
    ).toEqual(['auto', 'low', 'medium', 'high', 'xhigh']);
  });

  it.each(['gpt-image-2.5-1k'])(
    '将 %s 注册为仅支持官方像素尺寸的 GPT 图片模型',
    (modelId) => {
      const model = getStaticModelConfig(modelId);
      const params = getCompatibleParams(modelId);

      expect(model).toMatchObject({
        id: modelId,
        type: 'image',
        vendor: ModelVendor.GPT,
      });
      expect(
        getSizeOptionsForModel(modelId).map((option) => option.value)
      ).toEqual(['auto', '1024x1024', '1024x1536', '1536x1024']);
      expect(params.some((param) => param.id === 'resolution')).toBe(false);
      expect(
        params
          .find((param) => param.id === 'quality')
          ?.options?.map((option) => option.value)
      ).toEqual(['auto', 'low', 'medium', 'high']);
    }
  );

  it('在静态图片模型目录中公开全部 GPT Image 2.5 模型', () => {
    const imageModelIds = getStaticModelsByType('image').map(
      (model) => model.id
    );

    expect(imageModelIds).toEqual(
      expect.arrayContaining([
        'gpt-image-2.5-1k',
        'gpt-image-2.5',
        'gpt-image-2.5-vip',
        'gpt-image-2.5-sunburst',
        'gpt-image-2.5-flare',
      ])
    );
  });

  it('不再内置已下架的 GPT Image 旧模型', () => {
    expect(getStaticModelConfig('gpt-image-1')).toBeUndefined();
    expect(getStaticModelConfig('gpt-image-1.5')).toBeUndefined();
    expect(getCompatibleParams('gpt-image-1')).toEqual([]);
    expect(getCompatibleParams('gpt-image-1.5')).toEqual([]);
  });

  it('保留 Gemini preview 的旧 quality 档位参数', () => {
    const params = getCompatibleParams('gemini-3-pro-image-preview');
    const qualityParams = params.filter((param) => param.id === 'quality');

    expect(qualityParams).toHaveLength(1);
    expect(qualityParams[0]?.options?.map((option) => option.value)).toEqual([
      '1k',
      '2k',
      '4k',
    ]);
  });

  it('为 Midjourney 暴露 V9、V8、V8.1 和 V8.2 版本参数', () => {
    const params = getCompatibleParams('mj-imagine');
    const versionParam = params.find((param) => param.id === 'mj_v');

    expect(versionParam?.options?.map((option) => option.value)).toEqual([
      'default',
      '9',
      '8.2',
      '8.1',
      '8',
      '7',
      '6',
    ]);
  });

  it('为 Midjourney 参数使用标签兼容而不是固定模型 ID', () => {
    const params = getCompatibleParams('mj-imagine');

    ['mj_ar', 'mj_v', 'mj_style', 'mj_s', 'mj_q', 'mj_seed'].forEach(
      (paramId) => {
        expect(
          params.find((param) => param.id === paramId)?.compatibleModels
        ).toEqual([]);
        expect(
          params.find((param) => param.id === paramId)?.compatibleTags
        ).toEqual(['mj', 'midjourney']);
      }
    );
  });

  it('只为 Midjourney 模型暴露 Midjourney 参数', () => {
    setRuntimeModelConfigs([
      {
        id: 'mj_fast_background_eraser',
        label: 'mj_fast_background_eraser',
        type: 'image',
        vendor: ModelVendor.MIDJOURNEY,
        tags: ['runtime', 'mj'],
      },
    ]);

    const mjRuntimeParamIds = getCompatibleParams(
      'mj_fast_background_eraser'
    ).map((param) => param.id);
    const gptParamIds = getCompatibleParams('gpt-image-2').map(
      (param) => param.id
    );

    expect(mjRuntimeParamIds).toContain('mj_ar');
    expect(mjRuntimeParamIds).toContain('mj_v');
    expect(gptParamIds).not.toContain('mj_ar');
    expect(gptParamIds).not.toContain('mj_v');
  });

  it('按模型暴露 HappyHorse 参数控制', () => {
    const t2vParams = getCompatibleParams('happyhorse-1.0-t2v');
    const i2vParams = getCompatibleParams('happyhorse-1.0-i2v');
    const r2vParams = getCompatibleParams('happyhorse-1.0-r2v');
    const editParams = getCompatibleParams('happyhorse-1.0-video-edit');

    expect(getSizeOptionsForModel('happyhorse-1.0-r2v')[0]?.value).toBe(
      '1080P'
    );
    expect(
      r2vParams
        .find((param) => param.id === 'duration')
        ?.options?.map((option) => option.value)
    ).toEqual([
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
      '11',
      '12',
      '13',
      '14',
      '15',
    ]);
    expect(
      r2vParams
        .find((param) => param.id === 'ratio')
        ?.options?.map((option) => option.value)
    ).toEqual(['16:9', '9:16', '1:1', '4:3', '3:4']);
    expect(i2vParams.some((param) => param.id === 'ratio')).toBe(false);
    expect(editParams.some((param) => param.id === 'duration')).toBe(false);
    expect(editParams.some((param) => param.id === 'ratio')).toBe(false);
    expect(editParams.some((param) => param.id === 'audio_setting')).toBe(true);
    expect(t2vParams.some((param) => param.id === 'ratio')).toBe(true);
    expect(r2vParams.find((param) => param.id === 'seed')).toMatchObject({
      valueType: 'number',
      min: 0,
      max: 2147483647,
    });
    expect(
      r2vParams
        .find((param) => param.id === 'watermark')
        ?.options?.map((option) => option.value)
    ).toEqual(['true', 'false']);
    expect(
      r2vParams.find((param) => param.id === 'watermark')?.defaultValue
    ).toBe('false');
    expect(getStaticModelConfig('happyhorse-1.0-t2v')?.vendor).toBe(
      ModelVendor.HAPPYHORSE
    );
  });

  it('为 Omni Flash 系列按 Veo 3.1 暴露视频参数', () => {
    const omniFlashParams = getCompatibleParams('omni-flash');
    const omniComponentsParams = getCompatibleParams('omni-flash-components');

    expect(getStaticModelConfig('omni-flash')).toMatchObject({
      label: 'Gemini Omni Flash',
      type: 'video',
      vendor: ModelVendor.GEMINI,
      videoDefaults: {
        duration: '8',
        size: '1280x720',
        aspectRatio: '16:9',
      },
    });
    expect(getStaticModelConfig('omni-flash-components')).toMatchObject({
      label: 'Gemini Omni Flash Components',
      type: 'video',
      vendor: ModelVendor.GEMINI,
      videoDefaults: {
        duration: '8',
        size: '1280x720',
        aspectRatio: '16:9',
      },
    });

    for (const params of [omniFlashParams, omniComponentsParams]) {
      expect(
        params
          .find((param) => param.id === 'duration')
          ?.options?.map((option) => option.value)
      ).toEqual(['8']);
      expect(
        params
          .find((param) => param.id === 'size')
          ?.options?.map((option) => option.value)
      ).toEqual(['1280x720', '720x1280']);
    }
  });

  it('默认目录新增九个模型并隐藏旧 GPT 入口但保留解析', () => {
    const textIds = getStaticModelsByType('text').map((model) => model.id);
    const videoIds = getStaticModelsByType('video').map((model) => model.id);

    expect(textIds.slice(0, 6)).toEqual([
      'gpt-6-sol',
      'gpt-6-luna',
      'gpt-5.6-sol',
      'gpt-5.6-terra',
      'gpt-5.6-luna',
      'deepseek-v4-pro',
    ]);
    expect(videoIds).toEqual(
      expect.arrayContaining([
        'doubao-seedance-2-0-260128',
        'doubao-seedance-2-0-fast-260128',
        'doubao-seedance-2-0-mini-260615',
        'doubao-seedance-2-5-260628',
      ])
    );
    expect(textIds).not.toContain('gpt-5.4');
    expect(textIds).not.toContain('gpt-5.2');
    expect(textIds).not.toContain('gpt-5.1');
    expect(textIds).not.toContain('gpt-5-pro');
    expect(getStaticModelConfig('gpt-5.4')).toMatchObject({
      id: 'gpt-5.4',
      type: 'text',
    });
    expect(getStaticModelConfig('gpt-5.1')).toMatchObject({
      id: 'gpt-5.1',
      type: 'text',
    });
  });

  it.each([
    'doubao-seedance-2-0-260128',
    'doubao-seedance-2-0-fast-260128',
    'doubao-seedance-2-0-mini-260615',
  ])('Seedance 2.0 参数与官方 JSON 契约一致：%s', (modelId) => {
    const params = getCompatibleParams(modelId);
    expect(params.map((param) => param.id)).toEqual(
      expect.arrayContaining([
        'duration',
        'size',
        'ratio',
        'generate_audio',
        'seed',
        'camera_fixed',
      ])
    );
    const options = (paramId: string) =>
      params
        .find((param) => param.id === paramId)
        ?.options?.map((option) => option.value);

    expect(options('duration')).toEqual([
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
      '11',
      '12',
    ]);
    expect(options('size')).toEqual(['1080p', '720p', '480p']);
    expect(options('ratio')).toEqual([
      '16:9',
      '4:3',
      '1:1',
      '3:4',
      '9:16',
      '21:9',
      'adaptive',
    ]);
    expect(params.map((param) => param.id)).toEqual(
      expect.arrayContaining(['generate_audio', 'seed', 'camera_fixed'])
    );
  });

  it('Seedance 2.5 exposes its own duration and ratio boundaries', () => {
    const params = getCompatibleParams('doubao-seedance-2-5-260628');
    expect(params.map((param) => param.id)).toEqual(
      expect.arrayContaining(['watermark', 'output_format'])
    );
    const options = (paramId: string) =>
      params
        .find((param) => param.id === paramId)
        ?.options?.map((option) => option.value);

    expect(options('duration')).toHaveLength(27);
    expect(options('duration')?.[0]).toBe('4');
    expect(options('duration')?.[26]).toBe('30');
    expect(options('ratio')).toEqual([
      '16:9',
      '4:3',
      '1:1',
      '3:4',
      '9:16',
      '21:9',
      'adaptive',
    ]);
    expect(options('size')).toEqual(['1080p', '720p', '480p']);
    expect(params.find((param) => param.id === 'size')?.defaultValue).toBe(
      '480p'
    );
    expect(params.find((param) => param.id === 'duration')?.defaultValue).toBe(
      '4'
    );
    expect(params.map((param) => param.id)).not.toEqual(
      expect.arrayContaining(['seed', 'camera_fixed'])
    );
  });

  it('为运行时 MiniMax-H3 暴露官方视频参数', () => {
    setRuntimeModelConfigs([
      {
        id: 'MiniMax-H3',
        label: 'MiniMax-H3',
        type: 'video',
        vendor: ModelVendor.MINIMAX,
      },
    ]);

    const params = getCompatibleParams('MiniMax-H3');
    const param = (id: string) => params.find((item) => item.id === id);

    expect(param('duration')?.options?.map((option) => option.value)).toEqual([
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
      '11',
      '12',
      '13',
      '14',
      '15',
    ]);
    expect(param('duration')?.defaultValue).toBe('5');
    expect(param('size')?.options?.map((option) => option.value)).toEqual([
      '768P',
      '2K',
    ]);
    expect(param('size')?.defaultValue).toBe('768P');
    expect(param('ratio')?.options?.map((option) => option.value)).toEqual([
      '21:9',
      '16:9',
      '4:3',
      '1:1',
      '3:4',
      '9:16',
      'adaptive',
    ]);
    expect(param('ratio')?.defaultValue).toBe('16:9');
    expect(param('api_version')).toBeUndefined();
    expect(param('prompt_enhancement')).toMatchObject({
      label: '提示词增强',
      control: 'switch',
      defaultValue: 'false',
    });
    expect(params.some((item) => item.id === 'generate_audio')).toBe(false);

    const videoConfig = getVideoModelConfig('MiniMax-H3');
    expect(videoConfig.durationOptions.map((option) => option.value)).toEqual([
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
      '11',
      '12',
      '13',
      '14',
      '15',
    ]);
    expect(videoConfig.defaultDuration).toBe('5');
    expect(videoConfig.sizeOptions.map((option) => option.value)).toEqual([
      '768P',
      '2K',
    ]);
    expect(videoConfig.defaultSize).toBe('768P');
  });

  it('为 MiniMax-H3 提供置顶与 NEW 展示元数据', () => {
    expect(getStaticModelConfig('MiniMax-H3')).toMatchObject({
      id: 'MiniMax-H3',
      type: 'video',
      vendor: ModelVendor.MINIMAX,
      tags: ['new'],
      recommendedScore: 103,
    });
  });

  it('忽略 MiniMax-H3 模型 ID 的大小写差异', () => {
    setRuntimeModelConfigs([
      {
        id: 'MiniMax-H3',
        label: 'MiniMax-H3',
        type: 'video',
        vendor: ModelVendor.MINIMAX,
      },
    ]);

    const paramIds = getCompatibleParams('minimax-h3').map((param) => param.id);

    expect(paramIds).toEqual(
      expect.arrayContaining([
        'duration',
        'size',
        'ratio',
        'prompt_enhancement',
      ])
    );
    expect(paramIds).not.toContain('api_version');
  });
});
