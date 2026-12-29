import { useEffect, useState } from 'react';
import { tuziEmbeddedConfig } from '../services/tuzi-embedded-config';
import { TUZI_BRIDGE_EVENT } from '../services/tuzi-postmessage-bridge';
import { getTuziSystemUserId, hasTuziSystemToken } from '../services/tuzi-token-auth';
import type { TuziGalleryCategory, TuziSessionApiClient } from '../services/tuzi-session-api';

export interface GalleryAccess {
  client: TuziSessionApiClient;
  categories: TuziGalleryCategory[];
}

export function useTuziGalleryAccess(expanded: boolean) {
  const [access, setAccess] = useState<GalleryAccess | null>(null);
  useEffect(() => {
    if (!expanded || !tuziEmbeddedConfig.enabled) return;
    let version = 0;
    let current: TuziSessionApiClient | undefined;
    const refresh = async () => {
      if (current?.isCurrentGalleryAccount()) return;
      const request = ++version;
      setAccess(null);
      if (!getTuziSystemUserId() || !hasTuziSystemToken()) return;
      try {
        const { TuziSessionApiClient } = await import('../services/tuzi-session-api');
        if (request !== version) return;
        const client = new TuziSessionApiClient();
        current = client;
        const categories = await client.getGalleryCategories();
        if (request === version && categories.length && client.isCurrentGalleryAccount()) {
          setAccess({ client, categories });
        }
      } catch {
        if (request === version) current = undefined;
      }
    };
    void refresh();
    window.addEventListener(TUZI_BRIDGE_EVENT, refresh);
    window.addEventListener('storage', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      version++;
      window.removeEventListener(TUZI_BRIDGE_EVENT, refresh);
      window.removeEventListener('storage', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [expanded]);
  return expanded && access?.client.isCurrentGalleryAccount() ? access : null;
}
