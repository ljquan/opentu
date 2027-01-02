import { test, expect } from '../fixtures/test-base';

test('@production Mermaid 普通图表在消息和大图中保留中文标签', async ({
  page,
}) => {
  await page.goto('/sw-debug.html');
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('aitu-chat');
      request.onupgradeneeded = () => {
        request.result.createObjectStore('sessions');
        request.result.createObjectStore('messages');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = db.transaction(['sessions', 'messages'], 'readwrite');
    const now = Date.now();
    transaction.objectStore('sessions').put(
      {
        id: 'diagram-test',
        title: '图表',
        createdAt: now,
        updatedAt: now,
        messageCount: 1,
      },
      'diagram-test'
    );
    transaction.objectStore('messages').put(
      {
        id: 'diagram-message',
        sessionId: 'diagram-test',
        role: 'assistant',
        status: 'success',
        timestamp: now,
        content: '[[WORKFLOW_MESSAGE]]diagram-message',
        workflow: {
          id: 'diagram-workflow',
          name: '图表',
          generationType: 'text',
          prompt: '流程图',
          count: 1,
          status: 'completed',
          createdAt: now,
          steps: [
            {
              id: 'step',
              description: '生成图表',
              status: 'completed',
              mcp: 'chat',
              args: {},
              result: {
                content: '```mermaid\ngraph TD\n A[开始] --> B[完成]\n```',
              },
            },
          ],
        },
      },
      'diagram-message'
    );
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    localStorage.setItem(
      'aitu:chat:drawer-state',
      JSON.stringify({
        isOpen: true,
        activeSessionId: 'diagram-test',
        width: 480,
      })
    );
    localStorage.setItem('opentu-canvas-resources-2026-10-seen', 'true');
    localStorage.setItem(
      'opentu:announcement-dismissed:muse-video-2-0',
      'true'
    );
  });
  await page.goto('/');
  const inline = page.locator('.mermaid-renderer__container');
  await expect(inline.locator('svg')).toBeVisible();
  await expect(inline).toContainText('开始');
  await expect(inline).toContainText('完成');
  await inline.click();
  const preview = page.locator('.mermaid-preview-content');
  await expect(preview).toBeVisible();
  expect(await preview.innerHTML()).toBe(await inline.innerHTML());
});
