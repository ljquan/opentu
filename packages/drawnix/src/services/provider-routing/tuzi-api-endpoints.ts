import { tuziEmbeddedConfig } from '../tuzi-embedded-config';

export interface TuziApiEndpointSource {
  name?: string;
  url: string;
  description?: string;
}

export const TUZI_API_SOURCE_URL = 'https://github.com/tuziapi/tuzi-api';
export const TUZI_API_ACCELERATED_BASE_URL = 'https://apihk.tu-zi.com';
export const TUZI_API_STATUS_URL = 'https://api.tu-zi.com/api/status';
export const TUZI_API_REQUEST_ID_CORS_ENDPOINTS: TuziApiEndpointSource[] = [
  {
    name: '公网请求 ID 节点 1',
    url: 'https://bus.tu-zi.com',
    description: '公网跨域请求 ID 主节点',
  },
  {
    name: '公网请求 ID 节点 2',
    url: 'https://bus2.tu-zi.com',
    description: '公网跨域请求 ID 备用节点',
  },
  {
    name: '公网请求 ID 节点 3',
    url: 'https://bus3.tu-zi.com',
    description: '公网跨域请求 ID 备用节点',
  },
  {
    name: '公网请求 ID 节点 4',
    url: 'https://business.tu-zi.com',
    description: '公网跨域请求 ID 备用节点',
  },
];
export const TUZI_API_FALLBACK_ENDPOINTS: TuziApiEndpointSource[] = [
  {
    name: '香港加速站点',
    url: TUZI_API_ACCELERATED_BASE_URL,
    description: '国模优先加速站点',
  },
  {
    name: '主站点',
    url: 'https://api.tu-zi.com',
    description: '主站点',
  },
  {
    name: '备用站点1-cdn',
    url: 'https://apius.tu-zi.com',
    description: '备用站点',
  },
  {
    name: '备用站点 2-cdn',
    url: 'https://apicdn.tu-zi.com',
    description: 'cdn站',
  },
  {
    name: '美国地址（无前端）-cdn',
    url: 'https://api.sydney-ai.com',
    description: '无前端地址（代理商用）',
  },
  {
    name: '广州地址（无前端）',
    url: 'https://api.ourzhishi.top',
    description: '广州地址',
  },
  {
    name: '深圳地址（无前端）',
    url: 'https://apisz.ourzhishi.top',
    description: '深圳地址',
  },
];

let tuziApiEndpointSourceCache: TuziApiEndpointSource[] | null = null;

export function normalizeTuziApiEndpointUrl(url?: string | null): string {
  const trimmed = (url || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';

  try {
    const parsed = new URL(
      /^[a-z][a-z\d+\-.]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    );
    return parsed.origin;
  } catch {
    return trimmed;
  }
}

const TRUSTED_TUZI_API_ORIGINS = new Set(
  [...TUZI_API_FALLBACK_ENDPOINTS, ...TUZI_API_REQUEST_ID_CORS_ENDPOINTS].map(
    (endpoint) => normalizeTuziApiEndpointUrl(endpoint.url)
  )
);

const TUZI_REQUEST_ID_CORS_ORIGINS = new Set(
  TUZI_API_REQUEST_ID_CORS_ENDPOINTS.map((endpoint) =>
    normalizeTuziApiEndpointUrl(endpoint.url)
  )
);

export function isTrustedTuziApiBaseUrl(url?: string | null): boolean {
  return TRUSTED_TUZI_API_ORIGINS.has(normalizeTuziApiEndpointUrl(url));
}

/**
 * 本地联调地址只作为当前部署配置的直连 Tuzi 节点使用，不加入公网故障切换集合。
 */
export function isConfiguredTuziApiBaseUrl(url?: string | null): boolean {
  const configuredOrigin = normalizeTuziApiEndpointUrl(
    tuziEmbeddedConfig.apiBaseUrl
  );
  return Boolean(
    tuziEmbeddedConfig.enabled &&
      configuredOrigin &&
      normalizeTuziApiEndpointUrl(url) === configuredOrigin
  );
}

export function isTuziRequestRecoveryBaseUrl(url?: string | null): boolean {
  return isTrustedTuziApiBaseUrl(url) || isConfiguredTuziApiBaseUrl(url);
}

export function isTuziRequestIdCorsBaseUrl(url?: string | null): boolean {
  return TUZI_REQUEST_ID_CORS_ORIGINS.has(normalizeTuziApiEndpointUrl(url));
}

export function isTuziCompatibleBaseUrl(url?: string | null): boolean {
  if (isTrustedTuziApiBaseUrl(url)) {
    return true;
  }

  const normalized = normalizeTuziApiEndpointUrl(url);
  if (!normalized) {
    return false;
  }

  try {
    const hostname = new URL(normalized).hostname.toLowerCase();
    return hostname === 'tu-zi.com' || hostname.endsWith('.tu-zi.com');
  } catch {
    return false;
  }
}

function normalizeJsonLikeString(value: string): string {
  return value
    .replace(/([{,]\s*)([A-Za-z_$][\w$]*)(\s*:)/g, '$1"$2"$3')
    .replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, (_, text: string) =>
      JSON.stringify(text.replace(/\\'/g, "'"))
    )
    .replace(/,\s*([}\]])/g, '$1');
}

export function parseTuziApiAddressList(
  value: unknown
): TuziApiEndpointSource[] {
  if (!value) {
    return [];
  }

  const parsed =
    typeof value === 'string'
      ? JSON.parse(normalizeJsonLikeString(value))
      : value;

  if (!Array.isArray(parsed)) {
    return [];
  }

  const allowedUrls = new Set(
    TUZI_API_FALLBACK_ENDPOINTS.map((endpoint) =>
      normalizeTuziApiEndpointUrl(endpoint.url)
    )
  );
  const fallbackByUrl = new Map(
    TUZI_API_FALLBACK_ENDPOINTS.map((endpoint) => [
      normalizeTuziApiEndpointUrl(endpoint.url),
      endpoint,
    ])
  );

  const endpoints: Array<TuziApiEndpointSource | null> = parsed.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return null;
    }

    const url = String((item as { url?: unknown }).url || '').trim();
    const normalizedUrl = normalizeTuziApiEndpointUrl(url);
    if (!allowedUrls.has(normalizedUrl)) {
      return null;
    }

    const fallbackEndpoint = fallbackByUrl.get(normalizedUrl);
    return {
      name:
        String((item as { name?: unknown }).name || '').trim() ||
        fallbackEndpoint?.name,
      url: normalizedUrl,
      description:
        String((item as { description?: unknown }).description || '').trim() ||
        fallbackEndpoint?.description,
    };
  });
  return endpoints.filter((item): item is TuziApiEndpointSource =>
    Boolean(item)
  );
}

export async function loadTuziApiEndpointSources(): Promise<
  TuziApiEndpointSource[]
> {
  if (tuziApiEndpointSourceCache) {
    return tuziApiEndpointSourceCache;
  }

  const response = await fetch(
    typeof window !== 'undefined' &&
      /^http:\/\/(localhost|127\.0\.0\.1|192\.168\.)/.test(
        window.location.origin
      )
      ? '/__opentu_tuzi_proxy__/api/api/status'
      : TUZI_API_STATUS_URL,
    {
      cache: 'no-store',
    }
  );
  if (!response.ok) {
    throw new Error(`Failed to load tuzi-api endpoints: ${response.status}`);
  }

  const payload = await response.json();
  const endpoints = parseTuziApiAddressList(
    payload?.data?.api_address_list || payload?.api_address_list
  );
  tuziApiEndpointSourceCache =
    endpoints.length > 0 ? endpoints : TUZI_API_FALLBACK_ENDPOINTS;
  return tuziApiEndpointSourceCache;
}

export async function loadTuziApiEndpointBaseUrls(): Promise<string[]> {
  let endpoints: TuziApiEndpointSource[];
  try {
    endpoints = await loadTuziApiEndpointSources();
  } catch {
    endpoints = TUZI_API_FALLBACK_ENDPOINTS;
  }
  return endpoints.map((endpoint) => normalizeTuziApiEndpointUrl(endpoint.url));
}
