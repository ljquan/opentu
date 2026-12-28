import { useEffect, useRef } from 'react';

const TAB_SYNC_KEY = 'aitu-tab-sync-version';
const POLL_INTERVAL = 500; // 500ms 轮询间隔（比 Excalidraw 的 50ms 更保守）
const MAX_TAB_SYNC_EVENTS = 64;

// 生成当前标签页的唯一ID
const TAB_ID = `tab-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

export type TabSyncHandler = () => boolean | void | Promise<boolean | void>;

interface UseTabSyncOptions {
  /** Return false when busy so the next poll retries this version. */
  onSyncNeeded: TabSyncHandler;
  /** 是否启用 */
  enabled?: boolean;
  /** 当前画板 ID（用于过滤同步事件） */
  currentBoardId?: string | null;
}

interface TabSyncData {
  version: number;
  tabId: string;
  boardId?: string; // 变更的画板 ID
  eventId?: string;
}

interface TabSyncEnvelope {
  events: TabSyncData[];
}

function eventKey(data: TabSyncData): string {
  return data.eventId || `${data.tabId}:${data.version}`;
}

function readTabSyncEvents(): TabSyncData[] {
  try {
    const raw = localStorage.getItem(TAB_SYNC_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as TabSyncData | TabSyncEnvelope;
    if (Array.isArray(parsed)) return parsed;
    if (parsed && Array.isArray((parsed as TabSyncEnvelope).events)) {
      return (parsed as TabSyncEnvelope).events;
    }
    // 读取旧版单事件格式，保证升级期间的兼容性。
    if (parsed && typeof (parsed as TabSyncData).version === 'number') {
      return [parsed as TabSyncData];
    }
  } catch {
    // 兼容旧版本的纯数字标记，无法确定画板，直接忽略。
  }
  return [];
}

/**
 * 标签页同步 Hook
 *
 * 通过 localStorage 事件列表检测其他标签页的数据变更，
 * 当检测到其他标签页保存了数据时触发 onSyncNeeded 回调。
 */
export function useTabSync({
  onSyncNeeded,
  enabled = true,
  currentBoardId,
}: UseTabSyncOptions) {
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const intervalRef = useRef<ReturnType<typeof setInterval>>();

  // 初始化时忽略已有事件，避免新标签页重复应用历史保存。
  useEffect(() => {
    if (!enabled) return;
    for (const event of readTabSyncEvents()) {
      seenEventIdsRef.current.add(eventKey(event));
    }
  }, [enabled]);

  // 轮询检测
  useEffect(() => {
    if (!enabled) return;

    let active = true;
    let syncing = false;
    const checkSync = async () => {
      for (const data of readTabSyncEvents()) {
        const key = eventKey(data);
        if (seenEventIdsRef.current.has(key)) continue;
        // 自己的事件不需要重新加载，但必须记为已处理。
        if (data.tabId === TAB_ID) {
          seenEventIdsRef.current.add(key);
          continue;
        }
        // 无法确认画板归属的旧事件，以及其他画板的事件，都可以忽略。
        const shouldSync =
          currentBoardId && data.boardId && data.boardId === currentBoardId;
        if (!shouldSync) {
          seenEventIdsRef.current.add(key);
          continue;
        }
        if (syncing) return;
        syncing = true;
        try {
          const applied = await onSyncNeeded();
          if (active && applied !== false) {
            seenEventIdsRef.current.add(key);
          }
        } catch (error) {
          console.warn('[TabSync] Failed to apply board update:', error);
        } finally {
          syncing = false;
        }
        // 一次轮询只应用一个事件，下一轮继续处理其余保存。
        return;
      }
    };

    intervalRef.current = setInterval(() => {
      void checkSync();
    }, POLL_INTERVAL);

    // 标签页变为可见时立即检测，避免轮询间隔内用旧数据覆盖新数据
    const handleVisibilityChange = () => {
      if (!document.hidden) {
        void checkSync();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      active = false;
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [enabled, onSyncNeeded, currentBoardId]);
}

/**
 * 标记数据已保存，通知其他标签页同步
 * 在每次保存数据后调用此函数。
 * @param boardId 可选的画板 ID，用于通知其他标签页哪个画板发生了变更
 */
export function markTabSyncVersion(boardId?: string) {
  try {
    const v = Date.now();
    const data: TabSyncData = {
      version: v,
      tabId: TAB_ID,
      boardId,
      eventId: `${TAB_ID}:${v}:${Math.random().toString(36).slice(2)}`,
    };
    const envelope: TabSyncEnvelope = {
      events: [...readTabSyncEvents(), data].slice(-MAX_TAB_SYNC_EVENTS),
    };
    localStorage.setItem(TAB_SYNC_KEY, JSON.stringify(envelope));
  } catch {
    // 静默处理
  }
}
