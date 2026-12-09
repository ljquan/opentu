import type { GenerationParams } from '../types/task.types';

export const FLUX_31_MODEL_ID = 'flux-3.1-image';
export const FLUX_31_GENERATION_SCHEMA = 'tuzi.image.flux-3.1-generation-json';
export const FLUX_31_EDIT_SCHEMA = 'tuzi.image.flux-3.1-edit-form';
export const FLUX_31_RESOLUTIONS = ['auto', '1k', '2k', '4k'];
export const FLUX_31_LEGACY_SIZES = new Map([
  ['1024x1024', '1x1'],
  ['1536x1024', '3x2'],
  ['1024x1536', '2x3'],
]);
export const FLUX_31_RATIO_SIZES = [
  'auto',
  '1x1',
  '3x2',
  '2x3',
  '16x9',
  '9x16',
  '4x3',
  '3x4',
  '5x4',
  '4x5',
  '7x5',
  '5x7',
  '2x1',
  '1x2',
  '21x9',
  '9x21',
];
export const FLUX_31_OUTPUT_FORMATS = ['jpeg', 'png'];
export const FLUX_31_RESPONSE_FORMATS = ['url', 'b64_json'];
export const FLUX_31_MAX_REFERENCES = 10;

export function getFlux31TaskOutputFormat(
  params: GenerationParams
): 'auto' | 'png' | 'jpeg' | undefined {
  if ((params.modelRef?.modelId || params.model) !== FLUX_31_MODEL_ID)
    return undefined;
  const format =
    params.outputFormat ?? params.params?.output_format ?? params.output_format;
  return format === 'png' || format === 'jpeg' ? format : 'auto';
}
