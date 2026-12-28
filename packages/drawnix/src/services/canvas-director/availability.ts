/** Check before the composer accepts input or the handler acquires its send lock. */
export function directorUnavailableReason(): string | null {
  if (globalThis.isSecureContext === false) {
    return '当前地址无法使用画布创作。请复制提示词，在可信的 HTTPS 或本机 localhost 页面打开目标画板后再发送。';
  }
  if (
    typeof globalThis.crypto?.randomUUID !== 'function' ||
    typeof globalThis.navigator?.locks?.request !== 'function'
  ) {
    return '当前浏览器缺少画布创作所需的安全功能。请使用新版 Chrome、Edge 或 Safari 打开可信的 HTTPS 或本机 localhost 页面。';
  }
  return null;
}
