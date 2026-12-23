import { isMuseVideoModel, MUSE_TRANSIENT_PARAMS } from '../constants/muse-video';
import { NANO_BANANA_3_MODEL_ID, getBananaExtraControls, readBananaAttachments } from '../constants/nano-banana';
import { isHappyWanModel, HAPPYWAN_UNSUPPORTED_PARAMS, HAPPYWAN_MEDIA_PARAMS } from '../constants/happywan-video-models';
import { FLUX_31_MODEL_ID, FLUX_31_LEGACY_SIZES } from '../constants/flux-31-image';
import { KLING_45_MODEL, normalizeTuziVideoParams, getTuziVideoModelConfig } from '../constants/tuzi-video-models';
import { isSunoNativeModel } from './suno-native';
import { getSunoNativeParams } from './suno-native-params';
import {
  DEFAULT_TEXT_MODEL,
  getCompatibleParams,
  getDefaultAudioModel,
  getDefaultImageModel,
  getDefaultSizeForModel,
  getDefaultVideoModel,
  getModelConfig,
  getSizeOptionsForModel,
} from '../constants/model-config';
import {
  ASPECT_RATIO_OPTIONS,
  DEFAULT_ASPECT_RATIO,
  convertAspectRatioToSize,
} from '../constants/image-aspect-ratios';
import { LS_KEYS } from '../constants/storage-keys';
import {
  getDefaultModelParams,
  getVideoModelConfig,
  normalizeVideoModel,
} from '../constants/video-model-config';
import type { VideoModel } from '../types/video.types';
import type { GenerationType } from '../utils/ai-input-parser';
import { applyForcedSunoParams } from '../utils/suno-model-aliases';
import { isSeedance2ModelId } from '../utils/seedance-model';
import { matchFrameSizeForModel } from '../utils/frame-size-matcher';
import { sizeToAspectRatio } from './media-api/utils';
import { getEffectiveVideoCompatibleParams } from './video-binding-utils';
import { normalizeGPTImage25ResolutionParams, normalizeGPTImage26RasterParams } from './model-adapters/image-size-quality-resolver';
import { resolveGPTImage26OutputMode } from './model-adapters/gpt-image-26-request';

type PersistedParams = Record<string, string>;

interface StoredValue<T> {
  value: T;
  updatedAt: number;
}

export interface AIInputPreferences {
  generationType: GenerationType;
  selectedModel: string;
  selectedParams: PersistedParams;
  selectedCount: number;
  selectedSkillId: string;
}

export interface AIImageToolPreferences {
  currentModel: string;
  currentSelectionKey?: string | null;
  extraParams: PersistedParams;
  aspectRatio: string;
}

export interface AIVideoToolPreferences {
  currentModel: VideoModel;
  currentSelectionKey?: string | null;
  extraParams: PersistedParams;
  duration: string;
  size: string;
}

interface AIInputPreferencesStored extends AIInputPreferences {
  modeVersion?: number;
  scopedPreferences?: Partial<
    Record<GenerationType, Record<string, PersistedParams>>
  >;
}

interface ScopedImageToolPreferences {
  modelId: string;
  selectionKey?: string | null;
  extraParams?: PersistedParams;
  aspectRatio?: string;
}

interface ScopedVideoToolPreferences {
  modelId: VideoModel;
  selectionKey?: string | null;
  extraParams?: PersistedParams;
  duration?: string;
  size?: string;
}

interface AIImageToolPreferencesStored extends AIImageToolPreferences {
  scopedPreferences?: Record<string, ScopedImageToolPreferences>;
}

interface AIVideoToolPreferencesStored extends AIVideoToolPreferences {
  scopedPreferences?: Record<string, ScopedVideoToolPreferences>;
}

const COUNT_OPTIONS = new Set([1, 2, 3, 4, 5, 10, 20]);

function readStoredValue<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredValue<T> | T;
    if (parsed && typeof parsed === 'object' && 'value' in parsed) {
      return (parsed as StoredValue<T>).value;
    }
    return parsed as T;
  } catch {
    return null;
  }
}

function writeStoredValue<T>(key: string, value: T): void {
  try {
    const payload: StoredValue<T> = {
      value,
      updatedAt: Date.now(),
    };
    localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore storage failures in UI preference persistence.
  }
}

function asRecord(value: unknown): PersistedParams {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  return Object.entries(
    value as Record<string, unknown>
  ).reduce<PersistedParams>((acc, [key, item]) => {
    if (typeof item === 'string') {
      acc[key] = item;
    }
    return acc;
  }, {});
}

function getModelPreferenceKey(
  modelId: string,
  selectionKey?: string | null
): string {
  if (typeof selectionKey === 'string' && selectionKey.trim()) {
    return selectionKey.trim();
  }

  return modelId;
}

function getEnumOptionValues(param?: {
  options?: Array<{ value: string }>;
}): Set<string> {
  return new Set(param?.options?.map((option) => option.value) || []);
}

function migrateLegacyGPTImageQualityParam(
  compatibleParams: ReturnType<typeof getCompatibleParams>,
  persistedParams: PersistedParams
): PersistedParams {
  // Old unsupported 2.6 quality values must not silently select a new K tier.
  if (compatibleParams.some((param) => param.id === 'gpt_image_26_output')) {
    return persistedParams;
  }
  const resolutionParam = compatibleParams.find(
    (param) => param.id === 'resolution'
  );
  const qualityParam = compatibleParams.find((param) => param.id === 'quality');
  const resolutionOptions = getEnumOptionValues(resolutionParam);
  const qualityOptions = getEnumOptionValues(qualityParam);

  const hasGPTResolutionOptions =
    resolutionOptions.has('1k') &&
    resolutionOptions.has('2k') &&
    (resolutionOptions.has('4k') || resolutionOptions.has('auto'));
  const hasOfficialGPTQualityOptions =
    qualityOptions.has('auto') &&
    qualityOptions.has('low') &&
    qualityOptions.has('medium') &&
    qualityOptions.has('high');

  if (!hasGPTResolutionOptions || !hasOfficialGPTQualityOptions) {
    return persistedParams;
  }

  const nextParams = { ...persistedParams };
  const persistedResolution = nextParams.resolution;
  const persistedQuality = nextParams.quality;

  if (
    persistedQuality &&
    ['1k', '2k', '4k'].includes(persistedQuality) &&
    !resolutionOptions.has(persistedResolution)
  ) {
    nextParams.resolution = persistedQuality;
  }

  if (persistedQuality && !qualityOptions.has(persistedQuality)) {
    delete nextParams.quality;
  }

  // The removed top tier restores to the highest selectable billing tier.
  if (nextParams.resolution === '4k' && !resolutionOptions.has('4k')) {
    nextParams.resolution = '2k';
  }

  return nextParams;
}

function sanitizeSelectedParams(
  modelId: string,
  rawParams: unknown,
  options?: { excludeParamIds?: string[]; keepDefaultSize?: boolean }
): PersistedParams {
  let compatibleParams = getCompatibleParams(modelId);
  if (modelId === NANO_BANANA_3_MODEL_ID) compatibleParams = [...compatibleParams, ...getBananaExtraControls('all')];
  if (isSunoNativeModel(modelId)) {
    try { compatibleParams = getSunoNativeParams(modelId, asRecord(rawParams)); } catch { /* Discard removed actions. */ }
  }
  const excludeParamIds = new Set(options?.excludeParamIds || []);
  const persistedParams = normalizeGPTImage26RasterParams(modelId,
    normalizeGPTImage25ResolutionParams(
      modelId,
      migrateLegacyGPTImageQualityParam(compatibleParams, normalizeTuziVideoParams(modelId, asRecord(rawParams)))
    )
  );
  const nextParams: PersistedParams = {};

  const sizeParam = compatibleParams.find((param) => param.id === 'size');
  if (
    sizeParam &&
    !modelId.startsWith('mj') &&
    !excludeParamIds.has('size') &&
    options?.keepDefaultSize !== false
  ) {
    const persistedSize = modelId === FLUX_31_MODEL_ID
      ? FLUX_31_LEGACY_SIZES.get(persistedParams.size) ?? persistedParams.size
      : persistedParams.size;
    const isValidPersistedSize = sizeParam.options?.some(
      (option) => option.value === persistedSize
    );
    nextParams.size = isValidPersistedSize
      ? persistedSize
      : getDefaultSizeForModel(modelId);
  }

  compatibleParams.forEach((param) => {
    if (param.id === 'bananaMedia' && !excludeParamIds.has(param.id)) {
      try {
        const files = readBananaAttachments(persistedParams[param.id]);
        if (files.length) nextParams[param.id] = JSON.stringify(files);
      } catch { /* Invalid local references cannot be restored. */ }
      return;
    }
    if (excludeParamIds.has(param.id) || param.id === 'size' || param.control === 'file') return;

    const persistedValue = param.id === 'gpt_image_26_output'
      ? resolveGPTImage26OutputMode(modelId, persistedParams[param.id] || '')
      : persistedParams[param.id];
    const isValidPersistedValue =
      param.control === 'select' || param.control === 'multiselect'
        ? typeof persistedValue === 'string' && persistedValue !== ''
        : param.valueType === 'enum'
        ? param.options?.some((option) => option.value === persistedValue)
        : typeof persistedValue === 'string' && persistedValue !== '';

    if (isValidPersistedValue && persistedValue) {
      nextParams[param.id] = persistedValue;
      return;
    }

    if (param.defaultValue) {
      nextParams[param.id] = param.defaultValue;
    }
  });

  return applyForcedSunoParams(modelId, nextParams);
}

export function sanitizeImageToolExtraParams(
  modelId: string,
  rawParams: unknown
): PersistedParams {
  return sanitizeSelectedParams(modelId, rawParams);
}

function loadAIInputImageParams(
  modelId: string,
  selectionKey?: string | null
): PersistedParams | null {
  const stored =
    readStoredValue<Partial<AIInputPreferencesStored>>(
      LS_KEYS.AI_INPUT_PREFERENCES
    ) || {};
  const preferenceKey = getModelPreferenceKey(modelId, selectionKey);
  const scopedParams = stored.scopedPreferences?.image?.[preferenceKey];
  if (scopedParams) {
    return asRecord(scopedParams);
  }

  if (stored.generationType === 'image' && stored.selectedModel === modelId && !(modelId === NANO_BANANA_3_MODEL_ID && selectionKey)) {
    return asRecord(stored.selectedParams);
  }

  return null;
}

function saveAIInputImageParams(
  modelId: string,
  selectionKey: string | null | undefined,
  extraParams: PersistedParams
): void {
  const stored =
    readStoredValue<Partial<AIInputPreferencesStored>>(
      LS_KEYS.AI_INPUT_PREFERENCES
    ) || {};
  const preferenceKey = getModelPreferenceKey(modelId, selectionKey);
  const currentParams =
    stored.generationType === 'image' && stored.selectedModel === modelId
      ? asRecord(stored.selectedParams)
      : {};
  const scopedParams = asRecord(
    stored.scopedPreferences?.image?.[preferenceKey]
  );
  const mergedParams = sanitizeSelectedParams(modelId, modelId === NANO_BANANA_3_MODEL_ID ? extraParams : {
    ...currentParams,
    ...scopedParams,
    ...extraParams,
  });

  writeStoredValue<Partial<AIInputPreferencesStored>>(
    LS_KEYS.AI_INPUT_PREFERENCES,
    {
      ...stored,
      scopedPreferences: {
        ...(stored.scopedPreferences || {}),
        image: {
          ...(stored.scopedPreferences?.image || {}),
          [preferenceKey]: mergedParams,
        },
      },
    }
  );
}

function sanitizeVideoToolParams(
  modelId: string,
  rawParams: unknown,
  selectionKey?: string | null
): PersistedParams {
  const persistedParams = normalizeTuziVideoParams(modelId, withoutTransientInputs(modelId, asRecord(rawParams)));
  if (isSeedance2ModelId(modelId) && persistedParams.size?.includes('@')) {
    const [resolution, ratio] = persistedParams.size.split('@');
    persistedParams.size = resolution;
    if (ratio && !persistedParams.ratio) {
      persistedParams.ratio = ratio;
    }
  }
  const compatibleParams = getEffectiveVideoCompatibleParams(
    modelId,
    selectionKey?.endsWith(`::${modelId}`)
      ? { profileId: selectionKey.slice(0, -modelId.length - 2), modelId }
      : modelId,
    persistedParams
  );

  return compatibleParams.reduce<PersistedParams>((acc, param) => {
    const persistedValue = persistedParams[param.id];
    const isValidPersistedValue =
      param.valueType === 'enum'
        ? param.options?.some((option) => option.value === persistedValue)
        : typeof persistedValue === 'string' && persistedValue !== '';

    if (isValidPersistedValue && persistedValue) {
      acc[param.id] = persistedValue;
      return acc;
    }

    if (param.defaultValue) {
      acc[param.id] = param.defaultValue;
    }
    return acc;
  }, {});
}

function mergeVideoToolParams(
  extraParams: unknown,
  duration?: unknown,
  size?: unknown
): PersistedParams {
  return {
    ...asRecord(extraParams),
    ...(typeof duration === 'string' && duration.trim()
      ? { duration: duration.trim() }
      : {}),
    ...(typeof size === 'string' && size.trim() ? { size: size.trim() } : {}),
  };
}

function splitVideoToolParams(
  modelId: string,
  params: PersistedParams
): Pick<AIVideoToolPreferences, 'extraParams' | 'duration' | 'size'> {
  const defaultParams = getDefaultModelParams(normalizeVideoModel(modelId));
  const { duration, size, ...extraParams } = params;
  return {
    extraParams,
    duration: duration || defaultParams.duration,
    size: size || defaultParams.size,
  };
}

function loadAIInputVideoParams(
  modelId: string,
  selectionKey?: string | null
): PersistedParams | null {
  const stored =
    readStoredValue<Partial<AIInputPreferencesStored>>(
      LS_KEYS.AI_INPUT_PREFERENCES
    ) || {};
  const preferenceKey = getModelPreferenceKey(modelId, selectionKey);
  const scopedParams = stored.scopedPreferences?.video?.[preferenceKey];
  if (scopedParams) {
    return asRecord(scopedParams);
  }

  if (stored.generationType === 'video' && stored.selectedModel === modelId && (!getTuziVideoModelConfig(modelId) || !selectionKey)) {
    return asRecord(stored.selectedParams);
  }

  return null;
}

function saveAIInputVideoParams(
  modelId: string,
  selectionKey: string | null | undefined,
  selectedParams: PersistedParams
): void {
  const stored =
    readStoredValue<Partial<AIInputPreferencesStored>>(
      LS_KEYS.AI_INPUT_PREFERENCES
    ) || {};
  const preferenceKey = getModelPreferenceKey(modelId, selectionKey);
  const currentParams =
    stored.generationType === 'video' && stored.selectedModel === modelId && (!getTuziVideoModelConfig(modelId) || !selectionKey)
      ? asRecord(stored.selectedParams)
      : {};
  const scopedParams = asRecord(
    stored.scopedPreferences?.video?.[preferenceKey]
  );
  const mergedParams = sanitizeVideoToolParams(modelId, {
    ...currentParams,
    ...scopedParams,
    ...selectedParams,
  }, selectionKey);

  writeStoredValue<Partial<AIInputPreferencesStored>>(
    LS_KEYS.AI_INPUT_PREFERENCES,
    {
      ...stored,
      scopedPreferences: {
        ...(stored.scopedPreferences || {}),
        video: {
          ...(stored.scopedPreferences?.video || {}),
          [preferenceKey]: mergedParams,
        },
      },
    }
  );
}

function getDefaultModelForGenerationType(type: GenerationType): string {
  if (type === 'video') return getDefaultVideoModel();
  if (type === 'audio') return getDefaultAudioModel();
  if (type === 'text' || type === 'agent') return DEFAULT_TEXT_MODEL;
  return getDefaultImageModel();
}

function isValidGenerationType(value: unknown): value is GenerationType {
  return (
    value === 'image' ||
    value === 'video' ||
    value === 'audio' ||
    value === 'text' ||
    value === 'agent'
  );
}

function getSupportedAspectRatios(modelId: string): Set<string> {
  const sizeOptions = getSizeOptionsForModel(modelId);
  if (sizeOptions.length === 0) {
    return new Set(ASPECT_RATIO_OPTIONS.map((option) => option.value));
  }

  const supported = new Set<string>();
  sizeOptions.forEach((option) => {
    if (option.value === 'auto') {
      supported.add('auto');
      return;
    }
    const aspectRatio = sizeToAspectRatio(option.value.toLowerCase());
    if (
      aspectRatio &&
      ASPECT_RATIO_OPTIONS.some((item) => item.value === aspectRatio)
    ) {
      supported.add(aspectRatio);
    }
  });

  return supported.size > 0
    ? supported
    : new Set(ASPECT_RATIO_OPTIONS.map((option) => option.value));
}

function sanitizeAspectRatio(modelId: string, aspectRatio: unknown): string {
  if (typeof aspectRatio !== 'string') {
    return DEFAULT_ASPECT_RATIO;
  }

  const supportedAspectRatios = getSupportedAspectRatios(modelId);
  if (supportedAspectRatios.has(aspectRatio)) {
    return aspectRatio;
  }

  if (supportedAspectRatios.has('auto')) {
    return 'auto';
  }

  return DEFAULT_ASPECT_RATIO;
}

function sizeParamToAspectRatio(size: unknown): string | undefined {
  if (typeof size !== 'string' || !size.trim()) {
    return undefined;
  }

  if (size === 'auto') {
    return DEFAULT_ASPECT_RATIO;
  }

  const aspectRatio = sizeToAspectRatio(size.trim().toLowerCase());
  return ASPECT_RATIO_OPTIONS.some((option) => option.value === aspectRatio)
    ? aspectRatio
    : undefined;
}

function getSupportedImageToolSizeFromAspectRatio(
  modelId: string,
  aspectRatio: unknown
): string | undefined {
  const normalizedAspectRatio =
    typeof aspectRatio === 'string' &&
    ASPECT_RATIO_OPTIONS.some((option) => option.value === aspectRatio)
      ? aspectRatio
      : sanitizeAspectRatio(modelId, aspectRatio);
  if (normalizedAspectRatio === DEFAULT_ASPECT_RATIO) {
    return undefined;
  }

  const size = convertAspectRatioToSize(normalizedAspectRatio);
  if (
    size &&
    getSizeOptionsForModel(modelId).some((option) => option.value === size)
  ) {
    return size;
  }

  const [width, height] = normalizedAspectRatio.split(':').map(Number);
  return matchFrameSizeForModel(width, height, modelId);
}

function mergeImageToolAspectRatioParams(
  modelId: string,
  rawParams: unknown,
  aspectRatio: unknown
): PersistedParams {
  const params = asRecord(rawParams);
  if (params.size) {
    return params;
  }

  const size = getSupportedImageToolSizeFromAspectRatio(modelId, aspectRatio);
  return size ? { ...params, size } : params;
}

export function loadCanvasGenerationCount(): number {
  // The legacy shared count can come from a restored chat session or generation card.
  const count = readStoredValue<number>(LS_KEYS.CANVAS_GENERATION_COUNT);
  return count !== null && COUNT_OPTIONS.has(count) ? count : 1;
}

export function saveCanvasGenerationCount(count: number): void {
  if (COUNT_OPTIONS.has(count)) {
    writeStoredValue(LS_KEYS.CANVAS_GENERATION_COUNT, count);
  }
}

export function loadAIInputPreferences(): AIInputPreferences {
  const stored =
    readStoredValue<Partial<AIInputPreferencesStored>>(
      LS_KEYS.AI_INPUT_PREFERENCES
    ) || {};
  const rawGenerationType = stored.generationType;
  const isLegacyMode = stored.modeVersion !== 2;
  const generationType =
    isLegacyMode && rawGenerationType === 'text'
      ? 'agent'
      : isValidGenerationType(rawGenerationType)
      ? rawGenerationType
      : 'image';

  const fallbackModel = getDefaultModelForGenerationType(generationType);
  const persistedModel =
    typeof stored.selectedModel === 'string' ? stored.selectedModel : '';
  const persistedModelConfig = persistedModel
    ? getModelConfig(persistedModel)
    : null;
  const selectedModel =
    persistedModelConfig &&
    (persistedModelConfig.type === generationType ||
      ((generationType === 'text' || generationType === 'agent') &&
        persistedModelConfig.type === 'text'))
      ? persistedModel
      : fallbackModel;

  const selectedParams =
    generationType === 'agent'
      ? {}
      : sanitizeSelectedParams(selectedModel, stored.selectedParams);

  const selectedCount =
    generationType === 'agent' || generationType === 'text'
      ? 1
      : typeof stored.selectedCount === 'number' &&
        COUNT_OPTIONS.has(stored.selectedCount)
      ? stored.selectedCount
      : 1;

  return {
    generationType,
    selectedModel,
    selectedParams,
    selectedCount,
    selectedSkillId:
      typeof stored.selectedSkillId === 'string' &&
      stored.selectedSkillId.trim()
        ? stored.selectedSkillId.trim()
        : 'auto',
  };
}

function withoutTransientInputs(model: string, params: PersistedParams): PersistedParams {
  if (isMuseVideoModel(model)) return Object.fromEntries(Object.entries(params).filter(([key]) => !MUSE_TRANSIENT_PARAMS.includes(key)));
  if (model === KLING_45_MODEL) {
    return Object.fromEntries(Object.entries(params).filter(([key]) => ['size', 'duration', 'ratio'].includes(key)));
  }
  if (!isSunoNativeModel(model)) return params;
  const { file: _file, base64Data: _base64Data, ...rest } = params;
  return rest;
}

export function saveAIInputPreferences(preferences: AIInputPreferences): void {
  const stored =
    readStoredValue<Partial<AIInputPreferencesStored>>(
      LS_KEYS.AI_INPUT_PREFERENCES
    ) || {};
  writeStoredValue<AIInputPreferencesStored>(LS_KEYS.AI_INPUT_PREFERENCES, {
    ...stored,
    ...preferences,
    modeVersion: 2,
    selectedParams:
      preferences.generationType === 'agent' ? {} : withoutTransientInputs(preferences.selectedModel, preferences.selectedParams),
    selectedCount:
      preferences.generationType === 'agent' ||
      preferences.generationType === 'text'
        ? 1
        : preferences.selectedCount,
  } satisfies AIInputPreferencesStored);
}

export function loadAIImageToolPreferences(
  fallbackModel: string
): AIImageToolPreferences {
  const stored =
    readStoredValue<Partial<AIImageToolPreferencesStored>>(
      LS_KEYS.AI_IMAGE_TOOL_PREFERENCES
    ) || {};
  const persistedModel =
    typeof stored.currentModel === 'string' ? stored.currentModel : '';
  const persistedModelConfig = persistedModel
    ? getModelConfig(persistedModel)
    : null;
  const currentModel =
    persistedModelConfig?.type === 'image' ? persistedModel : fallbackModel;
  const currentSelectionKey =
    typeof stored.currentSelectionKey === 'string' &&
    stored.currentSelectionKey.trim()
      ? stored.currentSelectionKey.trim()
      : null;
  const rawExtraParams = mergeImageToolAspectRatioParams(
    currentModel,
    loadAIInputImageParams(currentModel, currentSelectionKey) ||
      stored.extraParams,
    stored.aspectRatio
  );
  const extraParams = sanitizeImageToolExtraParams(
    currentModel,
    rawExtraParams
  );

  return {
    currentModel,
    currentSelectionKey,
    extraParams,
    aspectRatio: sanitizeAspectRatio(
      currentModel,
      sizeParamToAspectRatio(extraParams.size) || stored.aspectRatio
    ),
  };
}

export function saveAIImageToolPreferences(
  preferences: AIImageToolPreferences
): void {
  const stored =
    readStoredValue<Partial<AIImageToolPreferencesStored>>(
      LS_KEYS.AI_IMAGE_TOOL_PREFERENCES
    ) || {};
  const preferenceKey = getModelPreferenceKey(
    preferences.currentModel,
    preferences.currentSelectionKey
  );
  const extraParams = sanitizeImageToolExtraParams(
    preferences.currentModel,
    mergeImageToolAspectRatioParams(
      preferences.currentModel,
      preferences.extraParams,
      preferences.aspectRatio
    )
  );

  writeStoredValue<Partial<AIImageToolPreferencesStored>>(
    LS_KEYS.AI_IMAGE_TOOL_PREFERENCES,
    {
      ...stored,
      ...preferences,
      extraParams,
      scopedPreferences: {
        ...(stored.scopedPreferences || {}),
        [preferenceKey]: {
          modelId: preferences.currentModel,
          selectionKey: preferences.currentSelectionKey || null,
          extraParams,
          aspectRatio: preferences.aspectRatio,
        },
      },
    } satisfies AIImageToolPreferencesStored
  );
  saveAIInputImageParams(
    preferences.currentModel,
    preferences.currentSelectionKey,
    extraParams
  );
}

export function loadAIVideoToolPreferences(
  fallbackModel: VideoModel
): AIVideoToolPreferences {
  const stored =
    readStoredValue<Partial<AIVideoToolPreferencesStored>>(
      LS_KEYS.AI_VIDEO_TOOL_PREFERENCES
    ) || {};
  const currentModel = normalizeVideoModel(
    stored.currentModel || fallbackModel
  );
  const currentSelectionKey =
    typeof stored.currentSelectionKey === 'string' &&
    stored.currentSelectionKey.trim()
      ? stored.currentSelectionKey.trim()
      : null;
  const selectedParams = sanitizeVideoToolParams(
    currentModel,
    loadAIInputVideoParams(currentModel, currentSelectionKey) ||
      mergeVideoToolParams(stored.extraParams, stored.duration, stored.size),
    currentSelectionKey
  );
  const splitParams = splitVideoToolParams(currentModel, selectedParams);

  return {
    currentModel,
    currentSelectionKey,
    ...splitParams,
  };
}

export function saveAIVideoToolPreferences(
  preferences: AIVideoToolPreferences
): void {
  const stored =
    readStoredValue<Partial<AIVideoToolPreferencesStored>>(
      LS_KEYS.AI_VIDEO_TOOL_PREFERENCES
    ) || {};
  const preferenceKey = getModelPreferenceKey(
    preferences.currentModel,
    preferences.currentSelectionKey
  );
  const selectedParams = sanitizeVideoToolParams(
    preferences.currentModel,
    mergeVideoToolParams(
      preferences.extraParams,
      preferences.duration,
      preferences.size
    ),
    preferences.currentSelectionKey
  );
  const splitParams = splitVideoToolParams(
    preferences.currentModel,
    selectedParams
  );

  writeStoredValue<Partial<AIVideoToolPreferencesStored>>(
    LS_KEYS.AI_VIDEO_TOOL_PREFERENCES,
    {
      ...stored,
      ...preferences,
      currentSelectionKey: preferences.currentSelectionKey || null,
      ...splitParams,
      scopedPreferences: {
        ...(stored.scopedPreferences || {}),
        [preferenceKey]: {
          modelId: preferences.currentModel,
          selectionKey: preferences.currentSelectionKey || null,
          ...splitParams,
        },
      },
    } satisfies AIVideoToolPreferencesStored
  );
  saveAIInputVideoParams(
    preferences.currentModel,
    preferences.currentSelectionKey,
    selectedParams
  );
}

export function loadScopedAIInputModelParams(
  generationType: GenerationType,
  modelId: string,
  selectionKey?: string | null,
  fallbackParams?: PersistedParams
): PersistedParams {
  const stored =
    readStoredValue<Partial<AIInputPreferencesStored>>(
      LS_KEYS.AI_INPUT_PREFERENCES
    ) || {};
  const preferenceKey = getModelPreferenceKey(modelId, selectionKey);
  const scopedParams =
    stored.scopedPreferences?.[generationType]?.[preferenceKey];
  const params = asRecord(scopedParams ?? fallbackParams);
  if (isMuseVideoModel(modelId)) return normalizeTuziVideoParams(modelId, withoutTransientInputs(modelId, scopedParams ? params : {}));
  if (modelId === KLING_45_MODEL) return withoutTransientInputs(modelId, scopedParams ? params : {});
  if (!scopedParams && modelId === NANO_BANANA_3_MODEL_ID) {
    for (const key of ['bananaOperation', 'bananaThinking', 'bananaSearch', 'bananaBackground', 'bananaMedia']) delete params[key];
  }
  if (!scopedParams && getTuziVideoModelConfig(modelId)) {
    // References and continuation identities belong to the original model/profile.
    delete params.video_media;
    delete params.previous_interaction_id;
    if (params.video_task === 'edit' || params.video_task === 'extend') delete params.video_task;
  }
  if (isHappyWanModel(modelId)) {
    for (const key of [...HAPPYWAN_UNSUPPORTED_PARAMS, 'reference_mode', 'video_task', 'previous_interaction_id']) delete params[key];
    if (!scopedParams) {
      for (const key of [...HAPPYWAN_MEDIA_PARAMS, 'reference_task_type']) delete params[key];
    }
  }
  return normalizeTuziVideoParams(modelId, params);
}

export function saveScopedAIInputModelParams(
  generationType: GenerationType,
  modelId: string,
  selectedParams: PersistedParams,
  selectionKey?: string | null
): void {
  const stored =
    readStoredValue<Partial<AIInputPreferencesStored>>(
      LS_KEYS.AI_INPUT_PREFERENCES
    ) || {};
  const preferenceKey = getModelPreferenceKey(modelId, selectionKey);

  writeStoredValue<Partial<AIInputPreferencesStored>>(
    LS_KEYS.AI_INPUT_PREFERENCES,
    {
      ...stored,
      scopedPreferences: {
        ...(stored.scopedPreferences || {}),
        [generationType]: {
          ...(stored.scopedPreferences?.[generationType] || {}),
          [preferenceKey]: withoutTransientInputs(modelId, asRecord(selectedParams)),
        },
      },
    }
  );
}

export function loadScopedAIImageToolPreferences(
  modelId: string,
  selectionKey?: string | null
): Pick<AIImageToolPreferences, 'extraParams' | 'aspectRatio'> {
  const stored =
    readStoredValue<Partial<AIImageToolPreferencesStored>>(
      LS_KEYS.AI_IMAGE_TOOL_PREFERENCES
    ) || {};
  const preferenceKey = getModelPreferenceKey(modelId, selectionKey);
  const scoped = stored.scopedPreferences?.[preferenceKey];
  const inputParams = loadAIInputImageParams(modelId, selectionKey);
  const storedAspectRatio = scoped?.aspectRatio ?? stored.aspectRatio;
  const rawExtraParams = mergeImageToolAspectRatioParams(
    modelId,
    inputParams ?? scoped?.extraParams ?? (modelId === NANO_BANANA_3_MODEL_ID && selectionKey !== stored.currentSelectionKey ? {} : stored.extraParams),
    storedAspectRatio
  );
  const extraParams = sanitizeImageToolExtraParams(modelId, rawExtraParams);

  return {
    extraParams,
    aspectRatio: sanitizeAspectRatio(
      modelId,
      sizeParamToAspectRatio(extraParams.size) || storedAspectRatio
    ),
  };
}

export function loadScopedAIVideoToolPreferences(
  modelId: VideoModel,
  selectionKey?: string | null
): Pick<AIVideoToolPreferences, 'extraParams' | 'duration' | 'size'> {
  const stored =
    readStoredValue<Partial<AIVideoToolPreferencesStored>>(
      LS_KEYS.AI_VIDEO_TOOL_PREFERENCES
    ) || {};
  const preferenceKey = getModelPreferenceKey(modelId, selectionKey);
  const scoped = stored.scopedPreferences?.[preferenceKey];
  const normalizedModel = normalizeVideoModel(modelId);
  const inputParams = loadAIInputVideoParams(normalizedModel, selectionKey);
  const canUseUnscoped = !getTuziVideoModelConfig(normalizedModel) ||
    (stored.currentModel === normalizedModel && getModelPreferenceKey(normalizedModel, stored.currentSelectionKey) === preferenceKey);
  const selectedParams = sanitizeVideoToolParams(
    normalizedModel,
    inputParams ??
      mergeVideoToolParams(
        scoped?.extraParams ?? (canUseUnscoped ? stored.extraParams : undefined),
        scoped?.duration ?? (canUseUnscoped ? stored.duration : undefined),
        scoped?.size ?? (canUseUnscoped ? stored.size : undefined)
      ),
    selectionKey
  );

  return splitVideoToolParams(normalizedModel, selectedParams);
}
