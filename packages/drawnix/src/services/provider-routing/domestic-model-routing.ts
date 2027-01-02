import {
  TUZI_API_ACCELERATED_BASE_URL,
  isTuziCompatibleBaseUrl,
} from './tuzi-api-endpoints';

/**
 * Domestic provider families that are available through the Tuzi marketplace.
 * Keep this list conservative: unknown dynamic IDs must retain their saved
 * provider route until their vendor can be identified safely.
 */
const DOMESTIC_MODEL_PATTERNS = [
  /(?:^|[-_.:/])(doubao|seedream|seedance)(?:[-_.:/]|$)/i,
  /(?:^|[-_.:/])kling(?:[-_.:/]|$)/i,
  /(?:^|[-_.:/])vidu(?:[-_.:/]|$)/i,
  /(?:^|[-_.:/])minimax(?:[-_.:/]|$)/i,
  /(?:^|[-_.:/])(?:qwen|wan)(?:[-_.:/]|\d|$)/i,
  /(?:^|[-_.:/])hunyuan(?:[-_.:/]|$)/i,
  /(?:^|[-_.:/])(?:glm|chatglm|cogview|cogvideo|zhipu)(?:[-_.:/]|$)/i,
  /(?:^|[-_.:/])(?:stepfun|step-)(?:[-_.:/]|$)/i,
  /(?:^|[-_.:/])deepseek(?:[-_.:/]|$)/i,
  /(?:^|[-_.:/])happyhorse(?:[-_.:/]|$)/i,
  /(?:^|[-_.:/])(?:kimi|moonshot)(?:[-_.:/]|$)/i,
  /(?:^|[-_.:/])(?:yi|01-ai|baichuan|spark|xinghuo|sensenova)(?:[-_.:/]|$)/i,
] as const;

export function isDomesticModelId(modelId?: string | null): boolean {
  const normalized = String(modelId || '').trim();
  return Boolean(
    normalized &&
      DOMESTIC_MODEL_PATTERNS.some((pattern) => pattern.test(normalized))
  );
}

export function isDomesticTuziRoute(
  baseUrl: string | null | undefined,
  modelId: string | null | undefined
): boolean {
  return isDomesticModelId(modelId) && isTuziCompatibleBaseUrl(baseUrl);
}

/**
 * Returns the transient primary endpoint for a domestic Tuzi route. Persisted
 * provider settings remain unchanged so users can still inspect or edit them.
 */
export function resolveDomesticTuziBaseUrl(
  baseUrl: string,
  modelId: string
): string {
  return isDomesticTuziRoute(baseUrl, modelId)
    ? `${TUZI_API_ACCELERATED_BASE_URL}/v1`
    : baseUrl;
}
