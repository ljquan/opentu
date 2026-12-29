import { useEffect, useRef } from 'react';
import { MessagePlugin } from 'tdesign-react';
import { requestAIInputPrefill } from '../services/ai-input-ui-events';
import { requestTuziParentContext } from '../services/tuzi-postmessage-bridge';
import { getTuziSystemUserId, getTuziSystemToken } from '../services/tuzi-token-auth';

const parameter = 'tuzi_gallery_case';

export function useTuziGalleryImport(boardId?: string | null) {
  const claimedQuery = useRef('');
  useEffect(() => {
    if (!boardId) return;
    const initialUrl = new URL(window.location.href);
    const ids = initialUrl.searchParams.getAll(parameter);
    const query = JSON.stringify(ids);
    if (!ids.length || claimedQuery.current === query) return;
    let active = true;
    const clearQuery = () => {
      const url = new URL(window.location.href);
      if (JSON.stringify(url.searchParams.getAll(parameter)) !== query) return;
      url.searchParams.delete(parameter);
      window.history.replaceState(window.history.state, '', url);
    };
    const load = async () => {
      if (!active) return;
      claimedQuery.current = query;
      const id = Number(ids[0]);
      if (ids.length !== 1 || !/^[1-9]\d*$/.test(ids[0]) || !Number.isSafeInteger(id)) {
        clearQuery();
        MessagePlugin.warning('案例编号无效，请从兔子案例库重新打开');
        return;
      }
      try {
        if (window.parent !== window) await requestTuziParentContext();
        if (!active) return;
        const account = getTuziSystemUserId();
        const token = getTuziSystemToken();
        const { TuziSessionApiClient } = await import('../services/tuzi-session-api');
        if (!active) return;
        const detail = await new TuziSessionApiClient().getGalleryCase(id);
        if (!active) return;
        clearQuery();
        if (account !== getTuziSystemUserId() || token !== getTuziSystemToken()) {
          MessagePlugin.warning('兔子账户已变化，请重新打开案例');
          return;
        }
        requestAIInputPrefill({ ...detail, source: 'tuzi-gallery', intent: 'restore', boardId });
      } catch (error) {
        if (!active) return;
        const failure = error as { code?: string; status?: number };
        if (!failure?.code || (failure.code === 'REQUEST_FAILED' &&
          (failure.status === undefined || failure.status >= 500))) {
          MessagePlugin.warning('暂时无法读取案例，可刷新页面重试');
          return;
        }
        clearQuery();
        MessagePlugin.warning('无法读取案例，请确认作品已公开且有访问权限，必要时绑定兔子账户后重试');
      }
    };
    queueMicrotask(load);
    return () => {
      active = false;
      if (claimedQuery.current === query) clearQuery();
    };
  }, [boardId]);
}
