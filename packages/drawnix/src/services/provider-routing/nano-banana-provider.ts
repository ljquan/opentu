import { isTuziCompatibleBaseUrl } from './tuzi-api-endpoints';

export function getBananaProvider(
  baseUrl?: string
): 'tuzi' | 'gateway' | undefined {
  if (isTuziCompatibleBaseUrl(baseUrl)) return 'tuzi';
  try {
    const { origin } = new URL(baseUrl || '');
    if (origin === 'https://cwcw.space' || origin === 'https://gwgw.space')
      return 'gateway';
  } catch {
    /* A profile without an endpoint has no native controls. */
  }
  return undefined;
}
