// Shared synchronous state without an import of provider initialization.
export type BridgeMode = 'unknown' | 'tuzi' | 'standalone';
export let mode: BridgeMode = 'unknown';

export function setBridgeMode(next: BridgeMode): void {
  mode = next;
}

export function isTuziBridgeConnected(): boolean {
  return mode === 'tuzi';
}
