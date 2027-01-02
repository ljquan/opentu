import { withTuziClientChannel } from '../tuzi-client-attribution';
import { SEEDREAM_FLASH_PATH } from '../../constants/seedream-flash';
import type {
  PreparedProviderTransportRequest,
  ProviderBaseUrlStrategy,
  ProviderTransportRequest,
  ResolvedProviderContext,
} from './types';
import {
  TUZI_API_FALLBACK_ENDPOINTS,
  isTuziRequestRecoveryBaseUrl,
  isTrustedTuziApiBaseUrl,
  loadTuziApiEndpointBaseUrls,
  normalizeTuziApiEndpointUrl,
} from './tuzi-api-endpoints';

function trimTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, '');
}

const TUZI_IMAGE_SUBMISSION_PATH_PATTERN =
  /^\/(?:(?:v\d+(?:beta\d*)?\/)?images\/(?:generations|edits)|api\/v3\/images\/generations)\/?$/i;
const TUZI_IMAGE_RECOVERY_PATH_PATTERN =
  /^\/(?:v\d+(?:beta\d*)?\/)?images\/generations\/result\/?$/i;

function discardResponseBody(response: Response): void {
  if (!response.body || response.bodyUsed) {
    return;
  }

  try {
    void response.body.cancel().catch(() => undefined);
  } catch {
    // Response body cleanup must not replace the request's actual outcome.
  }
}

function applyBaseUrlStrategy(
  baseUrl: string,
  strategy: ProviderBaseUrlStrategy = 'preserve'
): string {
  const normalizedBaseUrl = trimTrailingSlashes(baseUrl);

  switch (strategy) {
    case 'trim-v1':
      return normalizedBaseUrl.replace(/\/v1$/i, '');
    case 'ensure-v1':
      return /\/v1$/i.test(normalizedBaseUrl)
        ? normalizedBaseUrl
        : `${normalizedBaseUrl}/v1`;
    case 'preserve':
    default:
      return normalizedBaseUrl;
  }
}

function joinUrl(baseUrl: string, path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }

  const normalizedBase = trimTrailingSlashes(baseUrl);
  let normalizedPath = path.startsWith('/') ? path : `/${path}`;

  // Endpoint discovery and manually persisted bindings can include the API
  // version even when the provider base URL already ends with it. Collapse
  // only the shared version segment at the join boundary so a valid
  // /v1/images/generations request never becomes /v1/v1/images/generations.
  const baseVersionMatch = normalizedBase.match(/\/(v\d+(?:beta\d*)?)$/i);
  const pathVersionMatch = normalizedPath.match(
    /^\/(v\d+(?:beta\d*)?)(?:\/|$)/i
  );
  if (
    baseVersionMatch &&
    pathVersionMatch &&
    baseVersionMatch[1].toLowerCase() === pathVersionMatch[1].toLowerCase()
  ) {
    normalizedPath = normalizedPath.slice(pathVersionMatch[1].length + 1);
  }

  return `${normalizedBase}${normalizedPath}`;
}

function resolveLocalFlashProxyUrl(url: string, method?: string): string {
  if (
    !import.meta.env.DEV ||
    typeof window === 'undefined' ||
    !['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(
      (method || 'GET').toUpperCase()
    )
  )
    return url;

  try {
    const local = new URL(window.location.origin);
    const target = new URL(url);
    if (
      !['http:', 'https:'].includes(local.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(local.hostname) ||
      target.username ||
      target.password
    )
      return url;

    if (target.origin === 'https://apioss.tu-zi.com') {
      return new URL(
        `/__opentu_tuzi_apioss__${target.pathname}${target.search}`,
        local.origin
      ).href;
    }

    if (
      target.origin !== 'https://api.tu-zi.com' ||
      (method || 'GET').toUpperCase() !== 'POST' ||
      target.pathname !== SEEDREAM_FLASH_PATH
    )
      return url;

    // The existing Vite proxy has a fixed Tuzi upstream. Keep auth checks and
    // client attribution on the original URL before changing browser transport.
    return new URL(
      `/__opentu_tuzi_proxy__/api${target.pathname}${target.search}`,
      local.origin
    ).href;
  } catch {
    return url;
  }
}

function isAmbiguousNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  const cause = (error as Error & { cause?: unknown }).cause;
  const causeError = cause instanceof Error ? cause : undefined;
  const causeCode =
    cause && typeof cause === 'object' && 'code' in cause
      ? String((cause as { code?: unknown }).code || '')
      : '';
  const details = [
    error.name,
    error.message,
    causeError?.name,
    causeError?.message,
    causeCode,
  ]
    .filter(Boolean)
    .join(' ');

  return /Failed to fetch|fetch failed|Load failed|Network\s?Error|network (?:connection was lost|changed)|connection (?:reset|closed|terminated)|socket hang up|remoteprotocolerror|\b(?:ECONNRESET|ENETRESET|EPIPE|ERR_NETWORK|ERR_HTTP2_PROTOCOL_ERROR|ERR_QUIC_PROTOCOL_ERROR)\b|\bterminated\b/i.test(
    details
  );
}

export const IMAGE_SUBMISSION_OUTCOME_UNKNOWN_CODE =
  'IMAGE_SUBMISSION_OUTCOME_UNKNOWN';
const MAX_PROVIDER_SUCCESS_RESPONSE_BYTES = 64 * 1024 * 1024;
const MAX_PROVIDER_ERROR_RESPONSE_BYTES = 1 * 1024 * 1024;
const INITIAL_RESPONSE_BUFFER_BYTES = 64 * 1024;
const MAX_INITIAL_RESPONSE_BUFFER_BYTES = 1 * 1024 * 1024;

class ImageSubmissionOutcomeUnknownError extends Error {
  readonly code = IMAGE_SUBMISSION_OUTCOME_UNKNOWN_CODE;

  constructor(cause: unknown) {
    super('图片请求连接中断，正在确认生成结果');
    this.name = 'ImageSubmissionOutcomeUnknownError';
    (this as Error & { cause?: unknown }).cause = cause;
  }
}

class ProviderResponseTooLargeError extends Error {
  readonly code = 'PROVIDER_RESPONSE_TOO_LARGE';

  constructor(maxBytes: number) {
    super(`供应商响应超过 ${Math.floor(maxBytes / 1024 / 1024)} MiB 限制`);
    this.name = 'ProviderResponseTooLargeError';
  }
}

export function isImageSubmissionOutcomeUnknownError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      (error as { code?: unknown }).code ===
        IMAGE_SUBMISSION_OUTCOME_UNKNOWN_CODE
  );
}

interface ProviderResponseReadContext {
  signal?: AbortSignal;
  upstreamSignal?: AbortSignal;
  timeoutMs?: number;
  didTimeout: () => boolean;
  cleanup: () => void;
  allowImageSubmissionOutcomeUnknown: boolean;
  maxSuccessResponseBytes?: number;
}

const providerResponseReads = new WeakMap<
  Response,
  ProviderResponseReadContext
>();

function createRequestTimeoutError(timeoutMs?: number): Error {
  const timeoutMinutes = Math.floor((timeoutMs || 0) / 60000);
  const timeoutError = new Error(`请求超时（>${timeoutMinutes} 分钟）`);
  timeoutError.name = 'TimeoutError';
  return timeoutError;
}

function createRequestAbortError(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) {
    return signal.reason;
  }
  const abortError = new Error('The operation was aborted');
  abortError.name = 'AbortError';
  return abortError;
}

function getProviderResponseByteLimit(
  response: Response,
  maxSuccessResponseBytes?: number
): number {
  if (!response.ok) return MAX_PROVIDER_ERROR_RESPONSE_BYTES;
  return typeof maxSuccessResponseBytes === 'number' &&
    Number.isSafeInteger(maxSuccessResponseBytes) &&
    maxSuccessResponseBytes > 0
    ? maxSuccessResponseBytes
    : MAX_PROVIDER_SUCCESS_RESPONSE_BYTES;
}

function getDeclaredContentLength(response: Response): number | undefined {
  const value = response.headers.get('content-length')?.trim();
  if (!value || !/^\d+$/.test(value)) {
    return undefined;
  }

  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : Number.POSITIVE_INFINITY;
}

async function readProviderResponseBody(response: Response): Promise<string> {
  const bodyAlreadyUsed = response.bodyUsed;
  const context = providerResponseReads.get(response);
  if (context) {
    providerResponseReads.delete(response);
  }

  try {
    const maxBytes = getProviderResponseByteLimit(
      response,
      context?.maxSuccessResponseBytes
    );
    const declaredContentLength = getDeclaredContentLength(response);
    if (
      declaredContentLength !== undefined &&
      declaredContentLength > maxBytes
    ) {
      discardResponseBody(response);
      throw new ProviderResponseTooLargeError(maxBytes);
    }

    let result: string;
    if (!response.body || bodyAlreadyUsed) {
      result = await response.text();
    } else {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const readStream = (async () => {
        let bodyBytes = new Uint8Array(0);
        let totalBytes = 0;
        try {
          let readResult = await reader.read();
          while (!readResult.done) {
            const chunk = readResult.value;
            const nextTotalBytes = totalBytes + chunk.byteLength;
            if (nextTotalBytes > maxBytes) {
              const error = new ProviderResponseTooLargeError(maxBytes);
              void reader.cancel(error).catch(() => undefined);
              throw error;
            }

            if (nextTotalBytes > bodyBytes.byteLength) {
              const initialCapacity = Math.min(
                Math.max(
                  declaredContentLength ?? INITIAL_RESPONSE_BUFFER_BYTES,
                  INITIAL_RESPONSE_BUFFER_BYTES
                ),
                MAX_INITIAL_RESPONSE_BUFFER_BYTES
              );
              const nextCapacity = Math.min(
                maxBytes,
                Math.max(
                  nextTotalBytes,
                  bodyBytes.byteLength > 0
                    ? bodyBytes.byteLength * 2
                    : initialCapacity
                )
              );
              const expanded = new Uint8Array(nextCapacity);
              expanded.set(bodyBytes.subarray(0, totalBytes));
              bodyBytes = expanded;
            }
            bodyBytes.set(chunk, totalBytes);
            totalBytes = nextTotalBytes;
            readResult = await reader.read();
          }
          return decoder.decode(bodyBytes.subarray(0, totalBytes));
        } finally {
          reader.releaseLock();
        }
      })();
      void readStream.catch(() => undefined);

      if (!context?.signal) {
        result = await readStream;
      } else {
        const signal = context.signal;
        let abortTimer: ReturnType<typeof setTimeout> | undefined;
        let removeAbortListener: () => void = () => undefined;
        const aborted = new Promise<never>((_, reject) => {
          const abort = () => {
            const reason =
              signal.reason !== undefined
                ? signal.reason
                : createRequestAbortError(signal);
            abortTimer = setTimeout(() => {
              try {
                void reader.cancel(reason).catch(() => undefined);
              } catch {
                // A concurrently failed stream can already be unlocked here.
              }
              reject(reason);
            }, 0);
          };

          if (signal.aborted) {
            abort();
            return;
          }
          signal.addEventListener('abort', abort, { once: true });
          removeAbortListener = () =>
            signal.removeEventListener('abort', abort);
        });

        try {
          result = await Promise.race([readStream, aborted]);
        } finally {
          if (abortTimer !== undefined) {
            clearTimeout(abortTimer);
          }
          removeAbortListener();
        }
      }
    }
    if (context?.didTimeout()) {
      throw createRequestTimeoutError(context.timeoutMs);
    }
    if (context?.upstreamSignal?.aborted) {
      throw createRequestAbortError(context.upstreamSignal);
    }
    return result;
  } catch (error) {
    if (!context || bodyAlreadyUsed) {
      throw error;
    }
    if (context.didTimeout()) {
      throw createRequestTimeoutError(context.timeoutMs);
    }
    if (context.upstreamSignal?.aborted) {
      throw error;
    }
    if (error instanceof ProviderResponseTooLargeError) {
      throw error;
    }
    if (isImageSubmissionOutcomeUnknownError(error)) {
      throw error;
    }
    if (!context.allowImageSubmissionOutcomeUnknown) {
      throw error;
    }
    throw new ImageSubmissionOutcomeUnknownError(error);
  } finally {
    context?.cleanup();
  }
}

/**
 * 通过有界 reader 读取非流式响应。可信同步图片的 2xx 响应流中断会
 * 归类为提交结果未知；reader 正常结束后的 JSON 解析错误保持协议错误。
 */
export async function readProviderResponseJson<T = unknown>(
  response: Response
): Promise<T> {
  const text = await readProviderResponseText(response);
  return JSON.parse(text) as T;
}

/** 正常 EOF 后不根据文本内容猜测响应流是否中断。 */
export async function readProviderResponseText(
  response: Response
): Promise<string> {
  return readProviderResponseBody(response);
}

async function shouldRetryTuziResponse(
  context: ResolvedProviderContext,
  request: ProviderTransportRequest,
  response: Response
): Promise<boolean> {
  if (
    request.allowImageSubmissionRetry === false ||
    !isPostRequestMethod(request.method) ||
    !isTrustedTuziRequestTarget(context, request)
  ) {
    return false;
  }

  if (
    response.headers.get('X-Tuzi-Request-Accepted')?.trim().toLowerCase() ===
      'false' &&
    response.headers.get('X-Tuzi-Request-Retryable')?.trim().toLowerCase() ===
      'true'
  ) {
    return true;
  }

  // The acceleration gateway can reject a request before admission without
  // emitting the normal retry headers. This response is known to be safe to
  // replay because the upstream task was never accepted.
  if (response.status !== 403) {
    return false;
  }

  try {
    const payload = (await response.clone().json()) as {
      error?: { code?: unknown };
    };
    return payload.error?.code === 'not_admitted';
  } catch {
    return false;
  }
}

async function getTuziFallbackBaseUrls(
  baseUrl: string,
  fetcher: typeof fetch = fetch
): Promise<string[]> {
  if (!isTrustedTuziApiBaseUrl(baseUrl)) {
    return [];
  }

  const currentOrigin = normalizeTuziApiEndpointUrl(baseUrl);
  const versionSuffix = /\/v\d+(?:beta\d*)?\/?$/i.test(baseUrl.trim())
    ? baseUrl.trim().match(/(\/v\d+(?:beta\d*)?)\/?$/i)?.[1] || ''
    : '';
  const candidates =
    fetcher === fetch
      ? await loadTuziApiEndpointBaseUrls()
      : TUZI_API_FALLBACK_ENDPOINTS.map((endpoint) =>
          normalizeTuziApiEndpointUrl(endpoint.url)
        );
  return [...new Set(candidates)]
    .filter(
      (candidate) =>
        isTrustedTuziApiBaseUrl(candidate) &&
        normalizeTuziApiEndpointUrl(candidate) !== currentOrigin
    )
    .map((candidate) => `${candidate}${versionSuffix}`);
}

function buildQueryString(
  query?: Record<string, string | number | boolean | null | undefined>
): string {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(query || {})) {
    if (value === undefined || value === null || key.trim() === '') {
      continue;
    }
    params.set(key, String(value));
  }

  const result = params.toString();
  return result ? `?${result}` : '';
}

function mergeHeaders(
  baseHeaders?: Record<string, string>,
  overrideHeaders?: Record<string, string>
): Record<string, string> {
  return {
    ...(baseHeaders || {}),
    ...(overrideHeaders || {}),
  };
}

function applyAuthHeaders(
  context: ResolvedProviderContext,
  headers: Record<string, string>
): Record<string, string> {
  if (!context.apiKey) {
    return headers;
  }

  switch (context.authType) {
    case 'bearer':
      return { ...headers, Authorization: `Bearer ${context.apiKey}` };
    case 'header':
      if (
        headers.Authorization ||
        headers.authorization ||
        headers['X-API-Key'] ||
        headers['x-api-key']
      ) {
        return headers;
      }
      return { ...headers, 'X-API-Key': context.apiKey };
    case 'custom':
    case 'query':
    default:
      return headers;
  }
}

function applyAuthQuery(
  context: ResolvedProviderContext,
  query: Record<string, string | number | boolean | null | undefined>
): Record<string, string | number | boolean | null | undefined> {
  if (!context.apiKey || context.authType !== 'query') {
    return query;
  }

  if (query.api_key !== undefined || query.key !== undefined) {
    return query;
  }

  const authQueryKey =
    context.providerType === 'gemini-compatible' ? 'key' : 'api_key';

  return {
    ...query,
    [authQueryKey]: context.apiKey,
  };
}

function createTimeoutSignal(
  upstreamSignal: AbortSignal | undefined,
  timeoutMs: number | undefined
): {
  signal: AbortSignal | undefined;
  didTimeout: () => boolean;
  cleanup: () => void;
} {
  if (!timeoutMs || timeoutMs <= 0) {
    return {
      signal: upstreamSignal,
      didTimeout: () => false,
      cleanup: () => undefined,
    };
  }

  const controller = new AbortController();
  let didTimeout = false;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  const cleanup = () => {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
      timeoutId = undefined;
    }
    upstreamSignal?.removeEventListener('abort', abortFromUpstream);
  };

  const abortFromUpstream = () => {
    controller.abort(upstreamSignal?.reason);
    cleanup();
  };

  if (upstreamSignal?.aborted) {
    controller.abort(upstreamSignal.reason);
    return {
      signal: controller.signal,
      didTimeout: () => false,
      cleanup,
    };
  } else if (upstreamSignal) {
    upstreamSignal.addEventListener('abort', abortFromUpstream, { once: true });
  }

  timeoutId = setTimeout(() => {
    didTimeout = true;
    const error = new Error(`Request timeout after ${timeoutMs}ms`);
    error.name = 'TimeoutError';
    controller.abort(error);
    cleanup();
  }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => didTimeout,
    cleanup,
  };
}

function applyRequestIdHeader(
  headers: Record<string, string>,
  requestId: string | undefined,
  enabled: boolean,
  removeExisting: boolean
): Record<string, string> {
  if ((!requestId || !enabled) && !removeExisting) {
    return headers;
  }

  const nextHeaders = Object.fromEntries(
    Object.entries(headers).filter(
      ([name]) => name.toLowerCase() !== 'x-request-id'
    )
  );
  if (requestId && enabled) {
    nextHeaders['X-Request-Id'] = requestId;
  }
  return nextHeaders;
}

function isTrustedTuziRequestTarget(
  context: ResolvedProviderContext,
  request: Pick<ProviderTransportRequest, 'path' | 'baseUrlStrategy'>
): boolean {
  if (!isTuziRequestRecoveryBaseUrl(context.baseUrl)) {
    return false;
  }

  const resolvedBaseUrl = applyBaseUrlStrategy(
    context.baseUrl,
    request.baseUrlStrategy
  );
  const requestUrl = joinUrl(resolvedBaseUrl, request.path);

  return (
    !/^https?:\/\//i.test(requestUrl) ||
    isTuziRequestRecoveryBaseUrl(requestUrl)
  );
}

function isReadOnlyRequestMethod(method?: string): boolean {
  const normalizedMethod = (method || 'GET').toUpperCase();
  return normalizedMethod === 'GET' || normalizedMethod === 'HEAD';
}

function isPostRequestMethod(method?: string): boolean {
  return (method || 'GET').toUpperCase() === 'POST';
}

function getAbsoluteHttpOrigin(url: string): string | null {
  if (!/^https?:\/\//i.test(url)) {
    return null;
  }

  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function shouldInheritProviderCredentials(
  context: ResolvedProviderContext,
  requestUrl: string
): boolean {
  if (!/^https?:\/\//i.test(requestUrl)) {
    return true;
  }

  const profileOrigin = getAbsoluteHttpOrigin(context.baseUrl);
  const requestOrigin = getAbsoluteHttpOrigin(requestUrl);
  return Boolean(profileOrigin && requestOrigin === profileOrigin);
}

function isTuziRequestIdSubmission(
  context: ResolvedProviderContext,
  request: ProviderTransportRequest
): boolean {
  return Boolean(
    request.requestId &&
      isPostRequestMethod(request.method) &&
      isTrustedTuziRequestTarget(context, request)
  );
}

function isRecoverableTuziImageSubmission(
  context: ResolvedProviderContext,
  request: ProviderTransportRequest
): boolean {
  const requestPath = request.path.split(/[?#]/, 1)[0] || '';
  return (
    request.allowImageSubmissionOutcomeRecovery !== false &&
    isTuziRequestIdSubmission(context, request) &&
    isPostRequestMethod(request.method) &&
    TUZI_IMAGE_SUBMISSION_PATH_PATTERN.test(requestPath)
  );
}

function isTuziImageRecoveryQuery(
  context: ResolvedProviderContext,
  request: ProviderTransportRequest
): boolean {
  const requestPath = request.path.split(/[?#]/, 1)[0] || '';
  return Boolean(
    request.requestId &&
      (request.method || 'GET').toUpperCase() === 'GET' &&
      isTrustedTuziRequestTarget(context, request) &&
      TUZI_IMAGE_RECOVERY_PATH_PATTERN.test(requestPath)
  );
}

function allowsNetworkFallback(
  context: ResolvedProviderContext,
  request: ProviderTransportRequest
): boolean {
  return (
    isReadOnlyRequestMethod(request.method) &&
    isTrustedTuziRequestTarget(context, request)
  );
}

/** X-Request-Id 仅用于可信 Tuzi 的同步图片 POST 与对应结果查询。 */
export function canAttachProviderRequestIdHeader(
  context: ResolvedProviderContext,
  request: Pick<
    ProviderTransportRequest,
    | 'path'
    | 'method'
    | 'requestId'
    | 'baseUrlStrategy'
    | 'allowImageSubmissionOutcomeRecovery'
  >
): boolean {
  return (
    isRecoverableTuziImageSubmission(context, request) ||
    isTuziImageRecoveryQuery(context, request)
  );
}

export class ProviderTransport {
  prepareRequest(
    context: ResolvedProviderContext,
    request: ProviderTransportRequest
  ): PreparedProviderTransportRequest {
    const resolvedBaseUrl = applyBaseUrlStrategy(
      context.baseUrl,
      request.baseUrlStrategy
    );
    const requestUrl = joinUrl(resolvedBaseUrl, request.path);
    const credentialContext = shouldInheritProviderCredentials(
      context,
      requestUrl
    )
      ? context
      : { ...context, apiKey: '', extraHeaders: undefined };
    const directUrl = withTuziClientChannel(`${requestUrl}${buildQueryString(
      applyAuthQuery(credentialContext, request.query || {})
    )}`);
    const url = resolveLocalFlashProxyUrl(directUrl, request.method);
    const mergedHeaders = mergeHeaders(
      credentialContext.extraHeaders,
      request.headers
    );
    const authenticatedHeaders = applyAuthHeaders(
      credentialContext,
      mergedHeaders
    );
    const finalHeaders = applyRequestIdHeader(
      authenticatedHeaders,
      request.requestId,
      canAttachProviderRequestIdHeader(context, request),
      Boolean(request.requestId) || isReadOnlyRequestMethod(request.method)
    );
    return {
      url,
      headers: finalHeaders,
      init: {
        method: request.method || 'GET',
        headers: finalHeaders,
        body: request.body,
        signal: request.signal,
        credentials: url !== directUrl ? 'omit' : request.credentials,
      },
    };
  }

  async send(
    context: ResolvedProviderContext,
    request: ProviderTransportRequest
  ): Promise<Response> {
    const timeoutControl = createTimeoutSignal(
      request.signal,
      request.timeoutMs
    );
    const prepared = this.prepareRequest(context, {
      ...request,
      signal: timeoutControl.signal,
    });
    const recoverableImageSubmission = isRecoverableTuziImageSubmission(
      context,
      request
    );
    const fetcher = request.fetcher || fetch;
    let responseCleanupDeferred = false;
    const returnResponse = async (
      response: Response,
      allowImageSubmissionOutcomeUnknown = false
    ): Promise<Response> => {
      await request.onResponse?.(response);
      if (
        !request.controlledResponseBody &&
        !allowImageSubmissionOutcomeUnknown
      ) {
        return response;
      }
      providerResponseReads.set(response, {
        signal: timeoutControl.signal,
        upstreamSignal: request.signal,
        timeoutMs: request.timeoutMs,
        didTimeout: timeoutControl.didTimeout,
        cleanup: timeoutControl.cleanup,
        allowImageSubmissionOutcomeUnknown,
        maxSuccessResponseBytes: request.maxSuccessResponseBytes,
      });
      responseCleanupDeferred = true;
      return response;
    };
    const shouldContinueFallback = (error: unknown): boolean =>
      isAmbiguousNetworkError(error) && allowsNetworkFallback(context, request);
    const sendFallbackRequests = async (
      initialResponse?: Response,
      allowMutatingFallback = false
    ): Promise<Response | null> => {
      const fallbackBaseUrls = await getTuziFallbackBaseUrls(
        context.baseUrl,
        fetcher
      );
      let retryResponse = initialResponse;
      for (const fallbackBaseUrl of fallbackBaseUrls) {
        try {
          const fallbackPrepared = this.prepareRequest(
            { ...context, baseUrl: fallbackBaseUrl },
            { ...request, signal: timeoutControl.signal }
          );
          const fallbackResponse = await fetcher(
            fallbackPrepared.url,
            fallbackPrepared.init
          );
          const shouldRetryFallback = await shouldRetryTuziResponse(
            context,
            request,
            fallbackResponse
          );
          if (!shouldRetryFallback || !allowMutatingFallback) {
            if (retryResponse) {
              discardResponseBody(retryResponse);
            }
            return fallbackResponse;
          }
          if (retryResponse) {
            discardResponseBody(retryResponse);
          }
          retryResponse = fallbackResponse;
        } catch (fallbackError) {
          if (
            timeoutControl.didTimeout() ||
            !shouldContinueFallback(fallbackError)
          ) {
            if (retryResponse) {
              discardResponseBody(retryResponse);
            }
            throw fallbackError;
          }
        }
      }

      return retryResponse || null;
    };

    try {
      const response = await fetcher(prepared.url, prepared.init);
      if (!(await shouldRetryTuziResponse(context, request, response))) {
        return await returnResponse(
          response,
          recoverableImageSubmission && response.ok
        );
      }

      const fallbackResponse = await sendFallbackRequests(response, true);
      const finalResponse = fallbackResponse || response;
      return await returnResponse(
        finalResponse,
        recoverableImageSubmission && finalResponse.ok
      );
    } catch (error) {
      if (timeoutControl.didTimeout()) {
        throw createRequestTimeoutError(request.timeoutMs);
      }
      if (
        recoverableImageSubmission &&
        !request.signal?.aborted &&
        isAmbiguousNetworkError(error)
      ) {
        throw new ImageSubmissionOutcomeUnknownError(error);
      }
      if (shouldContinueFallback(error)) {
        const fallbackResponse = await sendFallbackRequests();
        if (fallbackResponse) {
          return await returnResponse(
            fallbackResponse,
            recoverableImageSubmission && fallbackResponse.ok
          );
        }
      }
      throw error;
    } finally {
      if (!responseCleanupDeferred) {
        timeoutControl.cleanup();
      }
    }
  }
}

export const providerTransport = new ProviderTransport();
