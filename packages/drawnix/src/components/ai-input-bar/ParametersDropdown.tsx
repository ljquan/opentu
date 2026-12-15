import { BananaMediaInput } from './BananaMediaInput';
import { NANO_BANANA_3_MODEL_ID } from '../../constants/nano-banana';
import { isHappyWanModel } from '../../constants/happywan-video-models';
import { isWanImageModel } from '../../constants/wan-image';
import { normalizeTuziVideoParams } from '../../constants/tuzi-video-models';
import { SunoFileInput } from '../shared/SunoFileInput';
/**
 * 参数下拉选择器组件
 *
 * 平铺展示当前模型所有可配置参数，每种参数分段显示其所有可选值
 * 支持键盘导航：上下键切换参数组，左右键切换选项，Tab/Enter 确认
 */

import React, {
  useState,
  useCallback,
  useRef,
  useEffect,
  useMemo,
} from 'react';
import { createPortal } from 'react-dom';
import { Switch } from 'tdesign-react';
import {
  Check,
  ChevronDown,
  Dices,
  Settings2,
  SlidersHorizontal,
} from 'lucide-react';
import { ATTACHED_ELEMENT_CLASS_NAME } from '@plait/core';
import {
  getCompatibleParams,
  getEffectiveWanImageParams,
  isGPTImage26ModelId,
  getGPTImage26SizeOptions,
  type ParamConfig,
} from '../../constants/model-config';
import { Z_INDEX } from '../../constants/z-index';
import { useControllableState } from '../../hooks/useControllableState';
import './parameters-dropdown.scss';
import { KeyboardDropdown, type DropdownPlacement } from './KeyboardDropdown';
import { HoverTip } from '../shared/hover';
import { SvgWriterModelSelect } from './SvgWriterModelSelect';
import { isGPTImage26ParamVisible, resolveGPTImage26OutputMode } from '../../services/model-adapters/gpt-image-26-request';
import { normalizeGPTImage26RasterParams } from '../../services/model-adapters/image-size-quality-resolver';

function getCompactEnumSummaryLabel(
  paramId: string,
  value: string,
  label: string
): string {
  if (paramId === 'size' || /万像素|high tier/i.test(label)) {
    return label.split('(')[0].trim();
  }

  if (paramId === 'duration') {
    return value === '-1' ? label : `${value}s`;
  }

  if (paramId === 'aspect_ratio') {
    return label.split(' ')[0] || value.replace(':', '×');
  }

  if (paramId === 'klingAction2') {
    return value === 'image2video' ? '图生' : '文生';
  }

  if (paramId === 'mode') {
    return value;
  }

  if (paramId === 'prompt_enhancement') {
    return value === 'true' ? '增强开' : '增强关';
  }

  return label;
}

function isRandomizableSeedParam(param: ParamConfig): boolean {
  return (
    param.valueType === 'number' && param.id.toLowerCase().includes('seed')
  );
}

function getRandomParamValue(param: ParamConfig): string {
  const min = Number.isFinite(param.min) ? (param.min as number) : 0;
  const max = Number.isFinite(param.max) ? (param.max as number) : 2147483647;
  const lower = Math.min(min, max);
  const upper = Math.max(min, max);

  if (param.integer !== false) {
    return String(Math.floor(Math.random() * (upper - lower + 1)) + lower);
  }

  const step = Number.isFinite(param.step) && param.step ? param.step : 1;
  const steps = Math.floor((upper - lower) / step);
  return String(lower + Math.floor(Math.random() * (steps + 1)) * step);
}

export interface ParametersDropdownProps {
  /** 当前选中的参数值映射 (id -> value) */
  selectedParams: Record<string, string>;
  /** 参数变更回调 */
  onParamChange: (
    paramId: string,
    value: string,
    options?: { keepOpen?: boolean }
  ) => void;
  /** 预先计算好的兼容参数列表（可选，传入则跳过内部计算） */
  compatibleParams?: ParamConfig[];
  /** 当前选中的模型 ID */
  modelId: string;
  referenceImageCount?: number;
  /** 语言 */
  language?: 'zh' | 'en';
  /** 是否禁用 */
  disabled?: boolean;
  /** 受控的打开状态 */
  isOpen?: boolean;
  /** 打开状态变化回调 */
  onOpenChange?: (open: boolean) => void;
  /** 排除的参数 ID 列表（已有专用 UI 的参数，如 size、duration） */
  excludeParamIds?: string[];
  /** 菜单展开方向；默认自动判断 */
  placement?: DropdownPlacement;
}

/**
 * 参数下拉选择器
 */
export const ParametersDropdown: React.FC<ParametersDropdownProps> = ({
  selectedParams: savedParams,
  onParamChange,
  compatibleParams: compatibleParamsProp,
  modelId,
  referenceImageCount = 0,
  language = 'zh',
  disabled = false,
  isOpen: controlledIsOpen,
  onOpenChange,
  excludeParamIds,
  placement = 'auto',
}) => {
  const selectedParams = useMemo(() => {
    const params = normalizeGPTImage26RasterParams(modelId, normalizeTuziVideoParams(modelId, savedParams));
    if (!isGPTImage26ModelId(modelId) || !params.gpt_image_26_output) {
      return params;
    }
    return {
      ...params,
      gpt_image_26_output: resolveGPTImage26OutputMode(modelId, params.gpt_image_26_output),
    };
  }, [modelId, savedParams]);
  const { value: isOpen, setValue: setIsOpen } = useControllableState({
    controlledValue: controlledIsOpen,
    defaultValue: false,
    onChange: onOpenChange,
  });

  // 键盘导航状态：当前高亮的参数组索引和选项索引
  const [highlightedParamIndex, setHighlightedParamIndex] = useState(0);
  const [highlightedOptionIndex, setHighlightedOptionIndex] = useState(0);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // 获取当前模型兼容的所有参数（排除已有专用 UI 的参数）
  const allParams = useMemo(() => {
    const modelParams = isWanImageModel(modelId)
      ? getEffectiveWanImageParams(modelId, selectedParams, referenceImageCount)
      : compatibleParamsProp ?? getCompatibleParams(modelId);
    const upscale = modelId === NANO_BANANA_3_MODEL_ID && selectedParams.bananaOperation === 'UPSCALE';
    const params = modelParams
      .filter(param => !upscale || param.id !== 'size')
      .map(param => selectedParams.bananaOperation === 'RASTER_LAYERS' && param.id === 'bananaBackground'
        ? { ...param, options: param.options?.filter(option => option.value !== 'TRANSPARENT') } : param)
      .map(param => upscale && param.id === 'imageSize'
        ? { ...param, options: param.options?.filter(option => option.value !== '1K') } : param)
      .filter((param) => param.control !== 'video-media')
      .filter((param) => modelId !== 'wan3.0-video' || param.id !== 'reference_mode')
      .filter(
        (param) => !isGPTImage26ModelId(modelId) || isGPTImage26ParamVisible(param.id, selectedParams)
      ).map((param) => isGPTImage26ModelId(modelId) && param.id === 'size'
      ? { ...param, options: getGPTImage26SizeOptions(modelId, selectedParams.gpt_image_26_output || 'auto') }
      : param);
    if (excludeParamIds && excludeParamIds.length > 0) {
      return params.filter((p) => !excludeParamIds.includes(p.id));
    }
    return params;
  }, [compatibleParamsProp, modelId, excludeParamIds, selectedParams, referenceImageCount]);

  const hasAdvancedParams = allParams.some((param) => param.advanced);
  const compatibleParams = useMemo(() => {
    const basic = allParams.filter((param) => !param.advanced);
    if (!advancedOpen) return basic;
    return [...basic, ...allParams.filter((param) => param.advanced)];
  }, [allParams, advancedOpen]);

  // 打开时重置高亮索引
  useEffect(() => {
    if (isOpen && compatibleParams.length > 0) {
      setHighlightedParamIndex(0);
      // 高亮当前选中的选项
      const firstParam = compatibleParams[0];
      const currentValue = selectedParams[firstParam.id];
      const optionIndex =
        firstParam.options?.findIndex((opt) => opt.value === currentValue) ?? 0;
      setHighlightedOptionIndex(optionIndex >= 0 ? optionIndex : 0);
    }
  }, [isOpen, compatibleParams, selectedParams]);

  // 获取触发器按钮上的概览文本
  const triggerLabel = useMemo(() => {
    if (compatibleParams.length === 0)
      return language === 'zh' ? '参数' : 'Params';

    const summaryParts: string[] = [];

    // 按顺序检查常见参数进行概览显示
    compatibleParams.forEach((param) => {
      const value = selectedParams[param.id];
      if (value) {
        if (param.id === 'bananaMedia') return;
        if (param.id === 'size') {
          summaryParts.push(value);
        } else if (param.id === 'aspect_ratio') {
          summaryParts.push(value.replace('x', ':'));
        } else if (param.control === 'multiselect') {
          try {
            const values: unknown = JSON.parse(value);
            if (Array.isArray(values)) {
              const labels = param.options?.filter((option) => values.includes(option.value)).map((option) => option.label) || [];
              if (labels.length) summaryParts.push(labels.join('/'));
            }
          } catch { /* Ignore incomplete drafts in the summary. */ }
        } else if (param.valueType === 'enum') {
          const option = param.options?.find((opt) => opt.value === value);
          if (option) {
            summaryParts.push(
              getCompactEnumSummaryLabel(param.id, value, option.label)
            );
          }
        } else {
          const displayValue =
            value.length > 10 ? `${value.slice(0, 10)}…` : value;
          summaryParts.push(
            `${param.shortLabel || param.label}:${displayValue}`
          );
        }
      }
    });

    if (summaryParts.length === 0)
      return language === 'zh' ? '配置参数' : 'Settings';
    return summaryParts.join(', ');
  }, [compatibleParams, selectedParams, language]);

  const handleToggle = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault(); // 阻止触发输入框失焦
      if (disabled) return;
      setIsOpen(!isOpen);
    },
    [disabled, isOpen, setIsOpen]
  );

  const selectParamValue = useCallback((paramId: string, value: string) => {
    if (modelId === NANO_BANANA_3_MODEL_ID && paramId === 'bananaOperation') {
      if (value === 'UPSCALE') {
        onParamChange('size', 'auto', { keepOpen: true });
        if (!selectedParams.imageSize || selectedParams.imageSize === '1K') onParamChange('imageSize', '2K', { keepOpen: true });
      }
      if (value === 'RASTER_LAYERS' && selectedParams.bananaBackground === 'TRANSPARENT') {
        onParamChange('bananaBackground', '', { keepOpen: true });
      }
    }
    // Carry the other half of a legacy combined size into the parent's draft.
    if (paramId === 'size' || paramId === 'ratio') {
      const other = paramId === 'size' ? 'ratio' : 'size';
      if (selectedParams[other] && selectedParams[other] !== savedParams[other]) {
        onParamChange(other, selectedParams[other], { keepOpen: true });
      }
    }
    onParamChange(paramId, value);
  }, [modelId, onParamChange, savedParams, selectedParams]);

  const handleOpenKey = useCallback(
    (key: string) => {
      if (key === 'Escape') {
        setIsOpen(false);
        return true;
      }

      const currentParam = compatibleParams[highlightedParamIndex];
      const optionsCount = currentParam?.options?.length ?? 0;

      if (key === 'ArrowDown') {
        // 切换到下一个参数组
        setHighlightedParamIndex((prev) => {
          const next = prev < compatibleParams.length - 1 ? prev + 1 : 0;
          // 重置选项索引到当前选中项或第一项
          const nextParam = compatibleParams[next];
          const currentValue = selectedParams[nextParam.id];
          const optIndex =
            nextParam.options?.findIndex((opt) => opt.value === currentValue) ??
            0;
          setHighlightedOptionIndex(optIndex >= 0 ? optIndex : 0);
          return next;
        });
        return true;
      }

      if (key === 'ArrowUp') {
        // 切换到上一个参数组
        setHighlightedParamIndex((prev) => {
          const next = prev > 0 ? prev - 1 : compatibleParams.length - 1;
          // 重置选项索引到当前选中项或第一项
          const nextParam = compatibleParams[next];
          const currentValue = selectedParams[nextParam.id];
          const optIndex =
            nextParam.options?.findIndex((opt) => opt.value === currentValue) ??
            0;
          setHighlightedOptionIndex(optIndex >= 0 ? optIndex : 0);
          return next;
        });
        return true;
      }

      if (key === 'ArrowRight') {
        // 在当前参数组内切换到下一个选项
        setHighlightedOptionIndex((prev) =>
          prev < optionsCount - 1 ? prev + 1 : 0
        );
        return true;
      }

      if (key === 'ArrowLeft') {
        // 在当前参数组内切换到上一个选项
        setHighlightedOptionIndex((prev) =>
          prev > 0 ? prev - 1 : optionsCount - 1
        );
        return true;
      }

      if (key === 'Enter' || key === ' ' || key === 'Tab') {
        // 选中当前高亮的选项
        const option = currentParam?.options?.[highlightedOptionIndex];
        if (option) {
          selectParamValue(currentParam.id, option.value);
        }
        return true;
      }

      return false;
    },
    [
      compatibleParams,
      highlightedParamIndex,
      highlightedOptionIndex,
      selectedParams,
      onParamChange,
      selectParamValue,
    ]
  );

  const handleValueSelect = useCallback(
    (paramId: string, value: string) => {
      selectParamValue(paramId, value);
    },
    [selectParamValue]
  );

  const handleFieldInput = useCallback(
    (paramId: string, value: string) => {
      onParamChange(paramId, value, { keepOpen: true });
    },
    [onParamChange]
  );

  const handleRandomParamValue = useCallback(
    (param: ParamConfig) => {
      onParamChange(param.id, getRandomParamValue(param), { keepOpen: true });
    },
    [onParamChange]
  );

  if (compatibleParams.length === 0) return null;

  const advancedToggle = (
    <div className="parameters-dropdown__advanced-toggle">
      <div className="parameters-dropdown__advanced-label">
        <SlidersHorizontal size={14} />
        <span>{language === 'zh' ? '高级功能' : 'Advanced'}</span>
      </div>
      <Switch
        size="small"
        value={advancedOpen}
        aria-label={language === 'zh' ? '高级功能' : 'Advanced'}
        onChange={(open) => {
          setAdvancedOpen(open);
          if (!open) {
            allParams
              .filter((param) => param.advanced)
              .forEach((param) => {
                onParamChange(param.id, '', { keepOpen: true });
              });
          }
        }}
      />
    </div>
  );

  return (
    <KeyboardDropdown
      isOpen={isOpen}
      setIsOpen={setIsOpen}
      disabled={disabled}
      openKeys={['Enter', ' ', 'ArrowDown', 'ArrowUp']}
      onOpenKey={handleOpenKey}
      placement={placement}
      minMenuHeight={240}
      maxMenuHeight={420}
    >
      {({ containerRef, menuRef, menuStyle, handleTriggerKeyDown }) => {
        return (
          <div className="parameters-dropdown" ref={containerRef}>
            <HoverTip content={`${triggerLabel} (↑↓ Tab)`} showArrow={false}>
              <button
                className={`parameters-dropdown__trigger ${
                  isOpen ? 'parameters-dropdown__trigger--open' : ''
                }`}
                onMouseDown={handleToggle}
                onKeyDown={handleTriggerKeyDown}
                type="button"
                disabled={disabled}
              >
                <span className="parameters-dropdown__label">
                  {triggerLabel}
                </span>
                <ChevronDown
                  size={14}
                  className={`parameters-dropdown__icon ${
                    isOpen ? 'parameters-dropdown__icon--open' : ''
                  }`}
                />
              </button>
            </HoverTip>
            {isOpen &&
              createPortal(
                <div
                  ref={menuRef}
                  className={`parameters-dropdown__menu parameters-dropdown__menu--flat ${ATTACHED_ELEMENT_CLASS_NAME}`}
                  style={{
                    ...menuStyle,
                    zIndex: Z_INDEX.DROPDOWN_PORTAL,
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="parameters-dropdown__header">
                    <Settings2 size={14} />
                    <span>
                      {language === 'zh'
                        ? '设置生成参数 (↑↓←→ Tab)'
                        : 'Parameters (↑↓←→ Tab)'}
                    </span>
                  </div>

                  <div className="parameters-dropdown__sections">
                    {compatibleParams.map((param, paramIndex) => {
                      const firstAdvanced =
                        param.advanced &&
                        !compatibleParams[paramIndex - 1]?.advanced;
                      const currentValue = selectedParams[param.id] ??
                        (modelId === NANO_BANANA_3_MODEL_ID && param.options?.[0]?.value === '' ? '' : undefined);
                      const isParamHighlighted =
                        paramIndex === highlightedParamIndex;
                      return (
                        <div
                          key={param.id}
                          className={`parameters-dropdown__section ${
                            isParamHighlighted
                              ? 'parameters-dropdown__section--highlighted'
                              : ''
                          }`}
                        >
                          {firstAdvanced && advancedToggle}
                          <div className="parameters-dropdown__section-title">
                            {param.label}
                          </div>
                          {param.description && (param.advanced || isHappyWanModel(modelId) || modelId.startsWith('suno/') || param.id === 'gpt_image_26_output') && (
                            <div className="parameters-dropdown__section-description">
                              {param.description}
                            </div>
                          )}
                          {param.id === 'svg_model' && isGPTImage26ModelId(modelId) ? (
                            <SvgWriterModelSelect
                              value={currentValue}
                              onChange={(value) => handleFieldInput(param.id, value)}
                              disabled={disabled}
                              language={language}
                            />
                          ) : param.id === 'bananaMedia' ? (
                            <BananaMediaInput value={currentValue} gateway={allParams.some(p => p.id === 'bananaSearch')}
                              onChange={value => handleFieldInput(param.id, value)} />
                          ) : param.control === 'file' ? (
                            <SunoFileInput label={param.label} value={currentValue} onChange={(value) => handleFieldInput(param.id, value)} />
                          ) : param.control === 'textarea' ? (
                            <textarea
                              className="parameters-dropdown__field-input"
                              aria-label={param.label}
                              rows={4}
                              value={currentValue || ''}
                              placeholder={param.id === 'audio_urls' ? '每行一个可公开下载的音频 URL' : param.label}
                              onChange={(event) => handleFieldInput(param.id, event.target.value)}
                              onMouseDown={(event) => event.stopPropagation()}
                              onKeyDown={(event) => event.stopPropagation()}
                            />
                          ) : param.control === 'select' || param.control === 'multiselect' ? (
                            <select
                              className="parameters-dropdown__field-input"
                              aria-label={param.label}
                              multiple={param.control === 'multiselect'}
                              value={param.control === 'multiselect' ? (() => {
                                try { const value = JSON.parse(currentValue || '[]'); return Array.isArray(value) ? value : []; } catch { return []; }
                              })() : currentValue || ''}
                              onKeyDown={(event) => event.stopPropagation()}
                              onChange={(event) => handleFieldInput(param.id,
                                param.control === 'multiselect'
                                  ? JSON.stringify(Array.from(event.target.selectedOptions).map((option) => option.value))
                                  : event.target.value)}
                            >
                              {param.control === 'select' && <option value="">{param.options?.length ? '请选择' : '当前渠道暂无已完成资源'}</option>}
                              {param.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                            </select>
                          ) : param.control === 'switch' && param.defaultValue === undefined ? (
                            <div className="parameters-dropdown__options parameters-dropdown__options--three-state" role="group" aria-label={param.label}>
                              {[
                                { value: '', label: '默认' },
                                { value: 'false', label: '关闭' },
                                { value: 'true', label: '开启' },
                              ].map((option) => {
                                const isSelected = (currentValue || '') === option.value;
                                return (
                                  <button
                                    key={option.label}
                                    type="button"
                                    aria-label={`${param.label}${option.label}`}
                                    aria-pressed={isSelected}
                                    className={`parameters-dropdown__option ${isSelected ? 'parameters-dropdown__option--selected' : ''}`}
                                    onClick={() => handleValueSelect(param.id, option.value)}
                                  >
                                    <span className="parameters-dropdown__option-label">{option.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          ) : param.control === 'switch' ? (
                            <div className="parameters-dropdown__switch-row">
                              <span className="parameters-dropdown__switch-state">
                                {currentValue === 'true' ? '开启' : '关闭'}
                              </span>
                              <Switch
                                size="small"
                                value={currentValue === 'true'}
                                aria-label={param.label}
                                onChange={(checked) =>
                                  handleValueSelect(
                                    param.id,
                                    checked ? 'true' : 'false'
                                  )
                                }
                              />
                            </div>
                          ) : param.valueType === 'enum' ? (
                            <div className="parameters-dropdown__options">
                              {param.options?.map((option, optionIndex) => {
                                const isSelected =
                                  currentValue === option.value;
                                const isOptionHighlighted =
                                  isParamHighlighted &&
                                  optionIndex === highlightedOptionIndex;
                                return (
                                  <button
                                    key={option.value}
                                    type="button"
                                    aria-pressed={isSelected}
                                    className={`parameters-dropdown__option ${
                                      isSelected
                                        ? 'parameters-dropdown__option--selected'
                                        : ''
                                    } ${
                                      isOptionHighlighted
                                        ? 'parameters-dropdown__option--highlighted'
                                        : ''
                                    }`}
                                    onClick={() =>
                                      handleValueSelect(param.id, option.value)
                                    }
                                    onMouseEnter={() => {
                                      setHighlightedParamIndex(paramIndex);
                                      setHighlightedOptionIndex(optionIndex);
                                    }}
                                  >
                                    <span className="parameters-dropdown__option-label">
                                      {option.label.split('(')[0].trim()}
                                    </span>
                                    {isSelected && (
                                      <Check
                                        size={12}
                                        className="parameters-dropdown__option-check"
                                      />
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <div
                              className={`parameters-dropdown__field ${
                                isRandomizableSeedParam(param)
                                  ? 'parameters-dropdown__field--with-action'
                                  : ''
                              }`}
                            >
                              <input
                                aria-label={param.label}
                                type={
                                  param.valueType === 'number'
                                    ? 'number'
                                    : 'text'
                                }
                                className="parameters-dropdown__field-input"
                                value={currentValue || ''}
                                placeholder={param.advanced ? param.label : param.description || param.label}
                                min={
                                  param.valueType === 'number'
                                    ? param.min
                                    : undefined
                                }
                                max={
                                  param.valueType === 'number'
                                    ? param.max
                                    : undefined
                                }
                                step={
                                  param.valueType === 'number'
                                    ? param.step
                                    : undefined
                                }
                                onChange={(event) =>
                                  handleFieldInput(param.id, event.target.value)
                                }
                                onMouseDown={(event) => event.stopPropagation()}
                                onKeyDown={(event) => event.stopPropagation()}
                              />
                              {isRandomizableSeedParam(param) && (
                                <HoverTip
                                  content={
                                    language === 'zh'
                                      ? '随机生成种子'
                                      : 'Randomize seed'
                                  }
                                  showArrow={false}
                                >
                                  <button
                                    type="button"
                                    className="parameters-dropdown__field-action"
                                    onClick={() =>
                                      handleRandomParamValue(param)
                                    }
                                    onMouseDown={(event) =>
                                      event.stopPropagation()
                                    }
                                  >
                                    <Dices size={14} />
                                  </button>
                                </HoverTip>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {hasAdvancedParams && !advancedOpen && advancedToggle}
                  </div>
                </div>,
                document.body
              )}
          </div>
        );
      }}
    </KeyboardDropdown>
  );
};
