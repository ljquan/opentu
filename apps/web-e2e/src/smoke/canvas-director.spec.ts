import { workspaceRoot } from '@nx/devkit';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/test-base';

async function prepare(page: Page, withProvider = true) {
  await page.addInitScript((seedProvider) => {
    localStorage.setItem('opentu-canvas-resources-2026-10-seen', 'true');
    if (seedProvider && !localStorage.getItem('director-test-seeded')) {
      localStorage.setItem('director-test-seeded', 'true');
      localStorage.setItem(
        'drawnix_settings',
        JSON.stringify({
          gemini: {
            apiKey: 'test-only',
            baseUrl: 'https://director.example.test/v1',
            modelName: 'gpt-4o',
          },
        })
      );
    }
  }, withProvider);
  await page.route('https://director.example.test/**', (route) =>
    route.fulfill({ json: { data: [{ id: 'gpt-4o' }, { id: 'gpt-image-2' }] } })
  );
  await page.goto('/');
  await expect(page.getByTestId('ai-input-textarea')).toBeVisible({
    timeout: 30000,
  });
  const dismiss = page.getByRole('button', { name: '不再提示' });
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
  await page.getByRole('button', { name: '展开对话' }).click();
  await page.getByRole('button', { name: '切换到画布创作模式' }).click();
  await expect(page.getByRole('combobox', { name: '创作引擎' })).toBeVisible();
}
async function boardChildren(page: Page) {
  return page.evaluate(() =>
    JSON.parse(JSON.stringify((window as any).__drawnixBoard?.children || []))
  );
}

test('@production 侧栏在窄窗口保留画布空间、收起重复输入栏并记住创作模式', async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await page.addInitScript(() =>
    localStorage.setItem('chat-drawer-width', '760')
  );
  await prepare(page);
  const drawer = page.getByTestId('chat-drawer');
  await expect(drawer).toBeVisible();
  const width = await drawer.evaluate((el) => el.getBoundingClientRect().width);
  const availableWidth = await page.evaluate(() =>
    Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        '--aitu-toolbar-side-panel-max-width'
      )
    )
  );
  expect(width).toBeGreaterThan(500);
  expect(width).toBeLessThanOrEqual(availableWidth);
  await page.setViewportSize({ width: 600, height: 800 });
  await expect
    .poll(() =>
      drawer.evaluate((el) => Math.round(el.getBoundingClientRect().width))
    )
    .toBe(600);
  await page.setViewportSize({ width: 900, height: 800 });
  await expect
    .poll(() =>
      drawer.evaluate((el) => Math.round(el.getBoundingClientRect().width))
    )
    .toBe(Math.round(width));
  await expect(page.getByTestId('ai-input-bar')).toBeHidden();
  await expect(
    page.getByRole('button', { name: '切换到普通聊天' })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: '切换到画布创作模式' })
  ).toBeVisible();
  await page.getByRole('button', { name: '切换到画布创作模式' }).click();
  await expect(drawer).toContainText('开始画布创作');
  await expect(page.locator('.enhanced-chat-input__textarea')).toHaveAttribute(
    'placeholder',
    '描述你的想法，让 AI 在画布上创作…'
  );
  await page.reload();
  await expect(
    page.getByRole('button', { name: '切换到普通聊天' })
  ).toBeVisible();
  await expect(page.getByRole('combobox', { name: '创作引擎' })).toBeVisible();
  await expect(page.getByTestId('ai-input-bar')).toBeHidden();
  await expect(page.getByTestId('chat-drawer')).toContainText('开始画布创作');
});

test('@production 桌面侧栏可拖到最大宽度并通过按钮还原', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem('chat-drawer-width', '480');
    localStorage.setItem(
      'opentu:announcement-dismissed:muse-video-2-0',
      'true'
    );
  });
  await prepare(page);
  const promoDismiss = page.getByText('知道了', { exact: true });
  if (await promoDismiss.isVisible().catch(() => false))
    await promoDismiss.click();
  const drawer = page.getByTestId('chat-drawer');
  const maxWidth = await page.evaluate(() => window.innerWidth);
  // The visible boundary is also the collapse control. Dragging it must resize
  // without triggering the click, while a plain click must still collapse.
  const boundary = page.getByRole('button', { name: '收起对话' });
  const boundaryBox = await boundary.boundingBox();
  expect(boundaryBox).not.toBeNull();
  await page.mouse.move(boundaryBox!.x + boundaryBox!.width / 2, 450);
  await page.mouse.down();
  await page.mouse.move(0, 450);
  await page.mouse.up();
  await expect(drawer).toHaveClass(/chat-drawer--open/);
  await expect
    .poll(() =>
      drawer.evaluate((el) => Math.round(el.getBoundingClientRect().width))
    )
    .toBe(Math.round(maxWidth));
  await page.getByRole('button', { name: '还原侧栏宽度' }).click();
  await expect
    .poll(() =>
      drawer.evaluate((el) => Math.round(el.getBoundingClientRect().width))
    )
    .toBe(480);

  const resizeHandle = drawer.locator('.chat-drawer__resize-handle');
  const handleBox = await resizeHandle.boundingBox();
  expect(handleBox).not.toBeNull();
  await page.mouse.move(handleBox!.x + handleBox!.width / 2, 450);
  await page.mouse.down();
  await page.mouse.move(0, 450);
  await page.mouse.up();
  await expect
    .poll(() =>
      drawer.evaluate((el) => Math.round(el.getBoundingClientRect().width))
    )
    .toBe(Math.round(maxWidth));
  await expect(
    page.getByRole('button', { name: '还原侧栏宽度' })
  ).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('chat-drawer-width')))
    .toBe('480');
  await expect
    .poll(() =>
      drawer.evaluate((el) => Math.round(el.getBoundingClientRect().width))
    )
    .toBe(Math.round(maxWidth));

  await page.getByRole('button', { name: '还原侧栏宽度' }).click();
  await expect(
    page.getByRole('button', { name: '最大化侧栏' })
  ).toHaveAttribute('aria-pressed', 'false');
  await expect
    .poll(() =>
      drawer.evaluate((el) => Math.round(el.getBoundingClientRect().width))
    )
    .toBe(480);
  await page.getByRole('button', { name: '最大化侧栏' }).click();
  await expect(
    page.getByRole('button', { name: '还原侧栏宽度' })
  ).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(() =>
      drawer.evaluate((el) => Math.round(el.getBoundingClientRect().width))
    )
    .toBe(Math.round(maxWidth));

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: '最大化侧栏' })).toBeHidden();
  await expect
    .poll(() =>
      drawer.evaluate((el) => Math.round(el.getBoundingClientRect().width))
    )
    .toBe(390);
});

test('@production 创作示例只补充草稿，模式和会话操作保持可用', async ({
  page,
}) => {
  await prepare(page);
  const drawer = page.getByTestId('chat-drawer');
  const input = page.locator('.enhanced-chat-input__textarea');
  const initialNodes = await boardChildren(page);
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') requests.push(request.url());
  });
  await expect(
    drawer.locator('.chat-drawer__header .model-selector')
  ).toHaveCount(0);
  await expect(
    drawer
      .locator('.ai-input-composer-shell__top-tools')
      .getByRole('combobox', { name: '创作引擎' })
  ).toBeVisible();
  const initialHeight = await input.evaluate(
    (el) => el.getBoundingClientRect().height
  );
  await input.fill('保留我的产品要求');
  await page.getByRole('button', { name: '创建图片草稿', exact: true }).click();
  await expect(input).toHaveValue(
    '保留我的产品要求\n在画布上创建一张暖色产品海报的图片草稿，先不生成。'
  );
  await expect(input).toBeFocused();
  await page.getByRole('button', { name: '规划视频分镜', exact: true }).click();
  await page.getByRole('button', { name: '添加画布文字', exact: true }).click();
  await expect(input).toHaveValue(
    /保留我的产品要求[\s\S]*三个产品广告视频分镜[\s\S]*一段产品海报文案/
  );
  await expect
    .poll(() => input.evaluate((el) => el.getBoundingClientRect().height))
    .toBeGreaterThan(initialHeight);
  expect(
    await input.evaluate((el) => el.getBoundingClientRect().height)
  ).toBeLessThanOrEqual(130);
  expect(await boardChildren(page)).toEqual(initialNodes);
  expect(requests).toEqual([]);
  await expect(drawer).toContainText('开始画布创作');
  await page.getByRole('button', { name: '切换到普通聊天' }).click();
  await expect(page.getByRole('combobox', { name: '创作引擎' })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: '选择模型', exact: true })
  ).toBeVisible();
  await expect(input).toHaveValue(/保留我的产品要求/);
  const examples = drawer.getByRole('group', { name: '对话示例' });
  for (const name of ['梳理一个想法', '写一段文案', '分析一张图片']) {
    await examples.getByRole('button', { name, exact: true }).click();
    await expect(input).toBeFocused();
  }
  await expect(input).toHaveValue(
    /保留我的产品要求[\s\S]*清晰的目标[\s\S]*介绍文案[\s\S]*提供的图片/
  );
  expect(await boardChildren(page)).toEqual(initialNodes);
  expect(requests).toEqual([]);
  await page.getByRole('button', { name: '会话列表', exact: true }).click();
  await expect(drawer.locator('.session-list')).toBeVisible();
  await page.getByRole('button', { name: '会话列表', exact: true }).click();
  await page.getByRole('button', { name: '新对话', exact: true }).click();
  await expect(input).toHaveValue('');
  await page.getByRole('button', { name: '关闭对话', exact: true }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByTestId('ai-input-bar')).toBeVisible();
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
  { width: 320, height: 568 },
]) {
  test(
    '@production 侧栏布局和弹层边界 ' + viewport.width + 'x' + viewport.height,
    async ({ page }, testInfo) => {
      await prepare(page);
      await page.setViewportSize(viewport);
      const input = page.locator('.enhanced-chat-input__textarea');
      const assertInside = async (selector: string) => {
        await expect
          .poll(async () => {
            const rect = await page.locator(selector).boundingBox();
            return (
              !!rect &&
              rect.width > 0 &&
              rect.height > 0 &&
              rect.x >= 0 &&
              rect.y >= 0 &&
              rect.x + rect.width <= viewport.width + 1 &&
              rect.y + rect.height <= viewport.height + 1
            );
          })
          .toBe(true);
      };
      await assertInside('.enhanced-chat-input__textarea');
      const drawer = page.getByTestId('chat-drawer');
      const labels = drawer.locator('.chat-empty__suggestion-label');
      for (const mode of ['切换到普通聊天', '切换到画布创作模式']) {
        await drawer.getByRole('button', { name: mode }).click();
        await expect(labels).toHaveCount(3);
        await expect
          .poll(() =>
            labels.evaluateAll((items) =>
              items.every(
                (item) =>
                  item.scrollWidth <= item.clientWidth &&
                  item.clientHeight <=
                    Math.ceil(parseFloat(getComputedStyle(item).lineHeight))
              )
            )
          )
          .toBe(true);
        const card = drawer.locator('.chat-empty--guided');
        await expect(card).toBeInViewport({ ratio: 0.99 });
        await expect
          .poll(() =>
            card.evaluate((el) => {
              const area = el.parentElement!.getBoundingClientRect();
              const rect = el.getBoundingClientRect();
              return Math.abs(
                rect.left - area.left - (area.right - rect.right)
              );
            })
          )
          .toBeLessThan(2);
      }
      // Mobile drawers must receive pointer events above the canvas toolbar.
      await expect
        .poll(() =>
          input.evaluate((el) => {
            const rect = el.getBoundingClientRect();
            return [rect.left + 2, rect.right - 2].every((x) =>
              el.contains(
                document.elementFromPoint(x, rect.top + rect.height / 2)
              )
            );
          })
        )
        .toBe(true);
      await page.screenshot({
        path: testInfo.outputPath('sidebar-layout.png'),
      });
      await page.getByRole('button', { name: '选择模型', exact: true }).click();
      await assertInside('.model-selector__dropdown');
      await page.getByPlaceholder('搜索模型...').fill('gpt-4o');
      await page
        .locator('.model-selector__dropdown .model-selector__item')
        .first()
        .click();
      await expect(page.locator('.model-selector__dropdown')).toHaveCount(0);
      await page
        .getByRole('combobox', { name: '创作引擎' })
        .selectOption('codex');
      await input.fill(
        Array(10).fill('测试长输入仍可打开本地连接面板').join('\n')
      );
      await page
        .getByRole('button', { name: '连接本地 Codex', exact: true })
        .click();
      await assertInside('.chat-drawer__codex-panel');
      // The panel must remain inside its clipping ancestor after input growth.
      const panel = await page
        .locator('.chat-drawer__codex-panel')
        .boundingBox();
      const content = await page.locator('.chat-drawer__content').boundingBox();
      expect(panel!.y).toBeGreaterThanOrEqual(content!.y);
      await page
        .getByRole('textbox', { name: 'Codex 配对码' })
        .fill('layout-test-only');
      await page.screenshot({
        path: testInfo.outputPath('sidebar-codex-panel.png'),
      });
      await page
        .getByRole('button', { name: '连接本地 Codex', exact: true })
        .click();
      await expect(
        page.getByRole('region', { name: '本地 Codex 连接' })
      ).toHaveCount(0);
      await page.getByRole('button', { name: '关闭对话', exact: true }).click();
      await expect(page.getByTestId('ai-input-bar')).toBeVisible();
    }
  );
}

test('供应商导演多轮真实画布编辑、撤销与刷新', async ({ page }, testInfo) => {
  await prepare(page);
  // Stub only the transport boundary. All hook, parser, Plait and history code is real.
  await page.evaluate(async (moduleUrl) => {
    const { chatService } = await import(/* @vite-ignore */ moduleUrl);
    (window as any).directorRound = 0;
    chatService.sendChatMessage = async (
      _h: any,
      _p: any,
      _a: any,
      callback: any
    ) => {
      const round = (window as any).directorRound++;
      const text = JSON.stringify(
        round === 0
          ? {
              content: '创建分镜',
              next: [
                {
                  mcp: 'canvas_apply_operations',
                  args: {
                    operations: [
                      {
                        kind: 'create_text',
                        x: 100,
                        y: 100,
                        text: '导演端到端文字',
                      },
                      {
                        kind: 'create_draft',
                        x: 100,
                        y: 200,
                        generationType: 'image',
                        prompt: '暖色产品广告第一镜头',
                      },
                      {
                        kind: 'create_draft',
                        x: 500,
                        y: 200,
                        generationType: 'video',
                        prompt: '产品缓慢旋转',
                      },
                    ],
                  },
                },
              ],
            }
          : { content: '已创建文字和两个生成草稿。', next: [] }
      );
      callback({ type: 'content', content: text });
      callback({ type: 'done' });
      return text;
    };
  }, '/@fs' + workspaceRoot + '/packages/drawnix/src/services/chat-service.ts');
  const input = page.locator('.enhanced-chat-input__textarea');
  await input.fill('创建一个文字、图片分镜和视频分镜');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect(page.getByTestId('chat-drawer')).toContainText(
    '已创建文字和两个生成草稿'
  );
  const nodes = await boardChildren(page);
  expect(nodes.filter((e: any) => e.generationNode)).toHaveLength(2);
  expect(
    nodes.some((e: any) => JSON.stringify(e.text).includes('导演端到端文字'))
  ).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('director-drafts.png') });
  await page.evaluate(() => (window as any).__drawnixBoard.undo());
  await expect
    .poll(
      async () =>
        (await boardChildren(page)).filter((e: any) => e.generationNode).length
    )
    .toBe(0);
  await page.evaluate(() => (window as any).__drawnixBoard.redo());
  await expect
    .poll(
      async () =>
        (await boardChildren(page)).filter((e: any) => e.generationNode).length
    )
    .toBe(2);
  await page.waitForTimeout(1300);
  await page.reload();
  await expect
    .poll(
      async () =>
        (await boardChildren(page)).filter((e: any) => e.generationNode).length
    )
    .toBe(2);
});

test('@production 创作环境不可用时保留提示词并阻止请求与配对', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (req) => {
    if (
      req.method() === 'POST' &&
      /director\.example\.test|127\.0\.0\.1:47291/.test(req.url())
    ) {
      requests.push(req.url());
    }
  });
  await page.addInitScript(() => {
    if (window.isSecureContext) {
      Object.defineProperty(navigator, 'locks', { value: undefined });
    }
  });
  await prepare(page);
  const drawer = page.getByTestId('chat-drawer');
  const input = drawer.locator('.enhanced-chat-input__textarea');
  const prompt = '保留这份分镜提示词';
  await expect(drawer.getByRole('alert')).toContainText('HTTPS');
  await input.fill(prompt);
  await drawer.getByRole('button', { name: '发送', exact: true }).click();
  await expect(input).toHaveValue(prompt);
  await page.getByRole('combobox', { name: '创作引擎' }).selectOption('codex');
  await expect(
    drawer.getByRole('button', { name: '连接本地 Codex' })
  ).toHaveCount(0);
  await input.press('Enter');
  await expect(input).toHaveValue(prompt);
  await expect(drawer.getByRole('alert')).toContainText('localhost');
  expect(requests).toEqual([]);
});

test('@production 本地 Codex 连接入口显示本站安装命令且拒绝未配对创作', async ({
  consoleLogs, page,
}) => {
  await prepare(page);
  await page.getByRole('combobox', { name: '创作引擎' }).selectOption('codex');
  await page.getByRole('button', { name: '连接本地 Codex' }).click();
  await expect(
    page
      .getByRole('region', { name: '本地 Codex 连接' })
      .getByText('首次使用？启动本地助手')
  ).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: '本地 Codex 连接' })
      .getByRole('textbox', { name: 'Codex 配对码' })
  ).toBeVisible();
  await page.getByRole('button', { name: '关闭本地 Codex 连接面板' }).click();
  await expect(
    page.getByRole('region', { name: '本地 Codex 连接' })
  ).toHaveCount(0);
  await page.getByRole('button', { name: '连接本地 Codex' }).click();
  await expect(
    page.getByRole('region', { name: '本地 Codex 连接' })
  ).toContainText('--origin ' + new URL(page.url()).origin);
  await page.getByRole('button', { name: '连接本地 Codex' }).click();
  consoleLogs.expectedErrors.push(/^\[useChatHandler\] Stream error: Error: 请先连接本地 Codex 助手\n/);
  await page.locator('.enhanced-chat-input__textarea').fill('创建文字');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect(page.getByTestId('chat-drawer')).toContainText(
    '请先连接本地 Codex 助手'
  );
  expect(
    (await boardChildren(page)).filter((e: any) => e.generationNode)
  ).toHaveLength(0);
});

test('@production 本地助手配对到真实画布工具执行、回执与完成', async ({
  consoleLogs, page,
  baseURL,
  browserName,
}) => {
  // This E2E imports the out-of-project bridge to run an isolated loopback fixture.
  // eslint-disable-next-line @nx/enforce-module-boundaries
  const { createBridge } = await import(
    '../../../../tools/codex-bridge/server.mjs'
  );
  let event: (message: unknown) => void;
  let request: (message: unknown) => void;
  let received = 0,
    starts = 0,
    interrupts = 0,
    now = Date.now();
  const bridge = createBridge({
    port: 0,
    now: () => now,
    origins: [new URL(baseURL!).origin],
    pairingCode: 'browser-pair-code',
    adapterFactory: (onEvent: typeof event, onRequest: typeof request) => {
      event = onEvent;
      request = onRequest;
      return {
        open: async () => Promise.resolve(),
        createThread: async () => ({
          thread: { id: 'browser-thread' },
          model: 'fixture-text',
          modelProvider: 'fixture',
        }),
        start: async () => {
          if (++starts > 1) return { turn: { id: 'second-turn' } };
          setTimeout(
            () =>
              request({
                id: 1,
                method: 'item/tool/call',
                params: {
                  threadId: 'browser-thread',
                  turnId: 'browser-turn',
                  tool: 'canvas_apply_operations',
                  callId: 'browser-call',
                  arguments: {
                    operations: [
                      {
                        kind: 'create_text',
                        x: 150,
                        y: 100,
                        text: 'Codex桥接真实画布',
                      },
                    ],
                  },
                },
              }),
            20
          );
          return { turn: { id: 'browser-turn' } };
        },
        reply: (_id: number, result: { success: boolean }) => {
          expect(result.success).toBe(true);
          received++;
          event({
            method: 'item/completed',
            params: {
              threadId: 'browser-thread',
              turnId: 'browser-turn',
              item: { type: 'agentMessage', text: '本机工具往返完成' },
            },
          });
          event({
            method: 'turn/completed',
            params: {
              threadId: 'browser-thread',
              turn: { id: 'browser-turn', status: 'completed' },
            },
          });
        },
        interrupt: async () => {
          interrupts++;
        },
        close: async () => Promise.resolve(),
      };
    },
  });
  const port = await bridge.listen();
  try {
    // Keep the real bridge URL in the browser so the production CSP is tested.
    // Forward only to this test's isolated listener, never to a user's helper.
    const fixtureBase = `http://127.0.0.1:${port}/v1/`;
    const bridgeBase = 'http://127.0.0.1:47291/v1/';
    const production = process.env['DIRECTOR_PRODUCTION'] === '1';
    if (!production) {
      // The dev run also exercises native preflight and loopback CORS.
      await page.addInitScript(
        ({ base, target }) => {
          const originalFetch = window.fetch.bind(window);
          window.fetch = (input, init) =>
            originalFetch(
              typeof input === 'string' && input.startsWith(base)
                ? target + input.slice(base.length)
                : input,
              init
            );
        },
        { base: bridgeBase, target: fixtureBase }
      );
    }
    let receiptPosts = 0;
    let failedReceipts = 0;
    page.on('requestfailed', (request) => {
      if (request.url() === (production ? bridgeBase : fixtureBase) + 'receipt')
        failedReceipts++;
    });
    await page.route(
      production ? bridgeBase + '**' : fixtureBase + 'receipt',
      async (route) => {
        const request = route.request();
        const path = request
          .url()
          .slice((production ? bridgeBase : fixtureBase).length);
        const dropReceipt =
          path === 'receipt' &&
          request.method() === 'POST' &&
          ++receiptPosts === 1;
        if (!production && !dropReceipt) return route.continue();
        const response = await route.fetch({
          url: fixtureBase + path,
          // Firefox preserves the original Host when a route changes ports.
          // The isolated bridge validates both Host and the browser's Origin.
          headers: { ...request.headers(), host: new URL(fixtureBase).host },
          maxRedirects: 0,
        });
        if (dropReceipt) {
          expect(response.ok()).toBe(true);
          const escapedUrl = request.url().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          // Browsers format this deliberately dropped response differently.
          if (browserName === 'chromium') {
            consoleLogs.expectedErrors.push(new RegExp(`^Failed to load resource: net::ERR_FAILED \\(${escapedUrl}\\)$`));
          } else if (browserName === 'firefox') {
            const message = `[JavaScript Error: "Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at ${request.url()}. (Reason: CORS request did not succeed). Status code: (null)."] ()`;
            consoleLogs.expectedErrors.push(
              new RegExp(`^${message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
            );
          }
          return route.abort('failed');
        }
        await route.fulfill({ response });
      }
    );
    await prepare(page);
    await page
      .getByRole('combobox', { name: '创作引擎' })
      .selectOption('codex');
    await page.getByRole('button', { name: '连接本地 Codex' }).click();
    await page
      .getByRole('textbox', { name: 'Codex 配对码' })
      .fill('browser-pair-code');
    await page.getByRole('button', { name: '配对连接', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Codex 已连接' })
    ).toBeVisible();
    await page.locator('.enhanced-chat-input__textarea').fill('创建文字');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect(page.getByTestId('chat-drawer')).toContainText(
      '本机工具往返完成'
    );
    expect(receiptPosts).toBe(2);
    expect(failedReceipts).toBe(1);
    expect(received).toBe(1);
    expect(
      (await boardChildren(page)).filter((e: any) =>
        JSON.stringify(e.text).includes('Codex桥接真实画布')
      )
    ).toHaveLength(1);
    await expect(page.getByTestId('chat-drawer')).toContainText('fixture-text');
    await page.locator('.enhanced-chat-input__textarea').fill('关闭页面时终止');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect.poll(() => starts).toBe(2);
    await page.close();
    // Browser shutdown may drop cancel. The helper must also reclaim idle runs.
    now += 31000;
    await expect.poll(() => interrupts).toBe(1);
    expect(received).toBe(1);
  } finally {
    await bridge.close();
  }
});

test('浏览器原生 Blob/FormData 保留参考图和蒙版', async ({ page }) => {
  await prepare(page);
  const result = await page.evaluate(async (moduleUrl) => {
    const { generateImageAsync } = await import(/* @vite-ignore */ moduleUrl);
    let submitted = false;
    const data =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF3cAAAAASUVORK5CYII=';
    const fetchImpl = async (input: any, init: any) => {
      if (String(input).startsWith('data:')) return fetch(input);
      if (init?.method === 'POST') {
        const form = init.body as FormData;
        submitted =
          form.get('input_reference') instanceof Blob &&
          form.get('mask') instanceof Blob &&
          (form.get('input_reference') as Blob).size > 0;
        return new Response(
          JSON.stringify({
            id: 'test-image',
            status: 'completed',
            progress: 100,
          })
        );
      }
      return new Response(
        JSON.stringify({
          id: 'test-image',
          status: 'completed',
          progress: 100,
          url: 'https://example.test/result.png',
        })
      );
    };
    await generateImageAsync(
      {
        model: 'gpt-image-2',
        prompt: 'edit',
        referenceImages: [data],
        maskImage: data,
      },
      { apiKey: 'test-only', baseUrl: 'https://example.test/v1', fetchImpl },
      { interval: 1, maxAttempts: 1 }
    );
    return submitted;
  }, '/@fs' + workspaceRoot + '/packages/drawnix/src/services/media-api/index.ts');
  expect(result).toBe(true);
});

for (const scenario of ['complete', 'stop', 'retry']) {
  const stopAfterFirst = scenario === 'stop';
  test(
    scenario === 'retry'
      ? '只重试明确失败的分镜，已完成的分镜不会重复提交'
      : stopAfterFirst
      ? '停止批次保留已受理结果，第二张草稿未提交'
      : '导演草稿确认后走原媒体队列，分镜重做与引用不自动付费',
    async ({ page }) => {
      await prepare(page);
      const posts: { url: string; body: unknown }[] = [];
      const image =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF3cAAAAASUVORK5CYII=';
      await page.route('https://director.example.test/**', async (route) => {
        const request = route.request();
        if (request.method() === 'POST') {
          posts.push({ url: request.url(), body: request.postData() });
          if (scenario === 'retry' && posts.length === 2) {
            return route.fulfill({
              status: 400,
              json: { error: { message: '模拟第二镜头失败' } },
            });
          }
          await route.fulfill({
            json: {
              created: 1,
              data: [{ url: image }],
              id: 'fixture-image-' + posts.length,
              status: 'completed',
              progress: 100,
              url: image,
            },
          });
        } else
          await route.fulfill({
            json: {
              data: [{ id: 'gpt-image-2' }, { id: 'gpt-4o' }],
              status: 'completed',
              progress: 100,
              url: image,
            },
          });
      });
      await page.evaluate(async (root) => {
        const { chatService } = await import(
          /* @vite-ignore */ root +
            '/packages/drawnix/src/services/chat-service.ts'
        );
        let round = 0;
        chatService.sendChatMessage = async (
          _h: any,
          _p: any,
          _a: any,
          callback: any
        ) => {
          const response = JSON.stringify(
            round++ === 0
              ? {
                  content: '准备两张草稿',
                  next: [
                    {
                      mcp: 'canvas_apply_operations',
                      args: {
                        operations: [
                          {
                            kind: 'create_draft',
                            generationType: 'image',
                            x: 100,
                            y: 100,
                            prompt: 'director media first',
                          },
                          {
                            kind: 'create_draft',
                            generationType: 'image',
                            x: 500,
                            y: 100,
                            prompt: 'director media second',
                          },
                        ],
                      },
                    },
                  ],
                }
              : { content: '请确认媒体生成', next: [] }
          );
          callback({ type: 'content', content: response });
          callback({ type: 'done' });
          return response;
        };
      }, '/@fs' + workspaceRoot);
      await page
        .locator('.enhanced-chat-input__textarea')
        .fill('做两个产品分镜草稿');
      await page.getByRole('button', { name: '发送', exact: true }).click();
      await expect(page.getByTestId('chat-drawer')).toContainText(
        '请确认媒体生成'
      );
      await page.evaluate(async (root) => {
        const { resolveInvocationRoute, createModelRef } = await import(
          /* @vite-ignore */ root +
            '/packages/drawnix/src/utils/settings-manager.ts'
        );
        const { updateGenerationNode, notifyGenerationNodeChange } =
          await import(
            /* @vite-ignore */ root +
              '/packages/drawnix/src/services/generation-node.ts'
          );
        const board = (window as any).__drawnixBoard;
        const route = resolveInvocationRoute('image', 'gpt-image-2');
        for (const node of [...board.children].filter(
          (node: any) => node.generationNode
        ))
          updateGenerationNode(board, node.id, {
            ...node.generationNode,
            model: 'gpt-image-2',
            modelRef: createModelRef(route.profileId, 'gpt-image-2'),
            params: { size: '1024x1024' },
          });
        notifyGenerationNodeChange(board);
      }, '/@fs' + workspaceRoot);
      await page
        .getByRole('checkbox', { name: '选择生成草稿 1', exact: true })
        .check();
      await page
        .getByRole('checkbox', { name: '选择生成草稿 2', exact: true })
        .check();
      await page.getByRole('button', { name: '预览生成所选草稿' }).click();
      const confirmation = page.getByRole('region', { name: '生成确认' });
      await expect(confirmation).toContainText('共 2 个结果');
      expect(posts).toHaveLength(0);
      if (stopAfterFirst)
        await page.evaluate(async (url) => {
          const { chatStorageService } = await import(/* @vite-ignore */ url);
          const update = chatStorageService.updateMessage;
          chatStorageService.updateMessage = async (id: string, data: any) => {
            await update(id, data);
            if (
              id.startsWith('director-media:') &&
              data.director?.state === 'completed'
            ) {
              await new Promise<void>((resolve) => {
                (window as any).releaseFinish = resolve;
              });
            }
          };
        }, '/@fs' + workspaceRoot + '/packages/drawnix/src/services/chat-storage-service.ts');
      await page.getByRole('button', { name: '确认付费生成' }).click();
      if (stopAfterFirst) {
        await page.waitForFunction(() => !!(window as any).releaseFinish);
        await page.getByRole('button', { name: '停止后续提交' }).click();
        await page.evaluate(() => (window as any).releaseFinish());
        await expect(page.getByTestId('chat-drawer')).toContainText(
          '已提交 1 个草稿'
        );
        await expect
          .poll(
            async () =>
              (
                await boardChildren(page)
              ).filter((e: any) => e.type === 'image' && e.generationOrigin)
                .length,
            { timeout: 20000 }
          )
          .toBe(1);
        expect(
          (await boardChildren(page))
            .filter((e: any) => e.generationNode)
            .map((e: any) => e.generationNode.prompt)
        ).toEqual(['director media second']);
        expect(posts).toHaveLength(1);
        return;
      }
      await expect(page.getByTestId('chat-drawer')).toContainText(
        '已将 2 个草稿交给现有生成流程',
        { timeout: 30000 }
      );
      await expect.poll(() => posts.length, { timeout: 20000 }).toBe(2);
      if (scenario === 'retry') {
        const retry = page.getByRole('button', {
          name: '重试此分镜',
          exact: true,
        });
        await expect(retry).toBeVisible({ timeout: 15000 });
        await expect(
          page.getByRole('region', { name: '失败分镜' })
        ).toContainText('director media second');
        expect(posts).toHaveLength(2);
        await retry.click();
        await expect.poll(() => posts.length, { timeout: 15000 }).toBe(3);
        expect(posts[2].body).toContain('director media second');
        await expect(
          page.getByRole('region', { name: '分镜结果' }).getByText('重做草稿')
        ).toHaveCount(2, { timeout: 15000 });
        expect(
          posts.filter((item) =>
            String(item.body).includes('director media first')
          )
        ).toHaveLength(1);
        expect(posts).toHaveLength(3);
        return;
      }
      expect(posts.every((item) => item.url.includes('/images'))).toBe(true);
      expect(
        (await boardChildren(page)).filter((e: any) => e.generationNode)
      ).toHaveLength(0);
      await expect
        .poll(
          async () =>
            (
              await boardChildren(page)
            ).filter((e: any) => e.type === 'image' && !e.isVideo).length,
          { timeout: 20000 }
        )
        .toBeGreaterThanOrEqual(2);
      const results = page.getByRole('region', { name: '分镜结果' });
      await expect(results.getByText('重做草稿')).toHaveCount(2);
      const original = (await boardChildren(page)).filter(
        (e: any) => e.type === 'image' && e.generationOrigin
      );
      await results.getByText('重做草稿').first().click();
      await results.getByText('转视频草稿').first().click();
      await results.getByText('参考生图').first().click();
      const shots = (await boardChildren(page)).filter(
        (e: any) => e.generationNode
      );
      expect(shots).toHaveLength(3);
      expect(shots[0].generationNode).toMatchObject({
        prompt: original[0].generationOrigin.draft.generationNode.prompt,
        count: 1,
        model: 'gpt-image-2',
      });
      expect(shots[0].id).not.toBe(original[0].generationOrigin.draft.id);
      expect(shots[1].generationNode).toMatchObject({
        generationType: 'video',
        references: [{ sourceElementId: original[0].id }],
      });
      expect(shots[2].generationNode).toMatchObject({
        generationType: 'image',
        references: [{ sourceElementId: original[0].id }],
      });
      await page.waitForTimeout(1200);
      expect(posts).toHaveLength(2);
    }
  );
}

test('页面中断只保留待核对历史，不自动发起新请求', async ({ page }) => {
  await prepare(page);
  await page.evaluate(async (url) => {
    const { chatService } = await import(/* @vite-ignore */ url);
    chatService.sendChatMessage = () =>
      new Promise(() => {
        // Keep the provider request pending until this page unloads.
      });
  }, '/@fs' + workspaceRoot + '/packages/drawnix/src/services/chat-service.ts');
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('director.example.test'))
      posts.push(r.url());
  });
  await page.locator('.enhanced-chat-input__textarea').fill('中断恢复测试');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect(page.getByTestId('chat-drawer')).toContainText('正在规划下一步');
  await page.reload();
  await expect(page.getByTestId('chat-drawer')).toContainText(
    '创作记录待核对',
    { timeout: 20000 }
  );
  expect(posts).toEqual([]);
  expect(
    (await boardChildren(page)).filter((e: any) => e.generationNode)
  ).toHaveLength(0);
});

test('另一标签页不能并发写入，锁释放后仍能识别之前的提交', async ({
  page,
  context,
}) => {
  await prepare(page);
  const other = await context.newPage();
  await other.route('https://director.example.test/**', (route) =>
    route.fulfill({ json: { data: [] } })
  );
  await other.goto(page.url());
  await expect(other.getByTestId('chat-drawer')).toBeVisible({
    timeout: 20000,
  });
  const root = '/@fs' + workspaceRoot + '/packages/drawnix/src/services/';
  const input = await page.evaluate(async (root) => {
    const { chatStorageService } = await import(
      /* @vite-ignore */ root + 'chat-storage-service.ts'
    );
    const { withDirectorLease } = await import(
      /* @vite-ignore */ root + 'canvas-director/provider-engine.ts'
    );
    const { reserveDraft } = await import(
      /* @vite-ignore */ root + 'canvas-director/reservation.ts'
    );
    const { id } = await chatStorageService.createSession();
    const data = {
      sessionId: id,
      batchId: 'batch',
      boardId: 'shared',
      nodeId: 'one',
      workflowId: 'first',
      engine: 'provider',
    };
    return new Promise<typeof data>((resolve, reject) => {
      withDirectorLease(
        data.boardId,
        new AbortController().signal,
        async () => {
          const finish = await reserveDraft(data);
          await finish();
          await new Promise<void>((release) => {
            (window as any).releaseDirector = release;
            resolve(data);
          });
        }
      ).catch(reject);
    });
  }, root);
  const submit = () =>
    other.evaluate(
      async ({ root, input }) => {
        const { withDirectorLease } = await import(
          /* @vite-ignore */ root + 'canvas-director/provider-engine.ts'
        );
        const { reserveDraft } = await import(
          /* @vite-ignore */ root + 'canvas-director/reservation.ts'
        );
        try {
          await withDirectorLease(
            input.boardId,
            new AbortController().signal,
            () => reserveDraft({ ...input, workflowId: 'second' })
          );
          return 'unexpected submission';
        } catch (error) {
          return (error as Error).message;
        }
      },
      { root, input }
    );
  expect(await submit()).toContain('另一标签页');
  await page.evaluate(() => (window as any).releaseDirector());
  await expect.poll(submit).toContain('已有提交记录');
});

test('旧聊天和导演历史经环境备份往返只恢复可读记录', async ({ page }) => {
  await prepare(page);
  const result = await page.evaluate(async (root) => {
    const { chatStorageService: storage } = await import(
      /* @vite-ignore */ root + 'chat-storage-service.ts'
    );
    const { exportEnvironmentData, importEnvironmentData } = await import(
      /* @vite-ignore */ root + 'backup-restore/environment-backup-service.ts'
    );
    const { id: sessionId } = await storage.createSession();
    const old = {
      sessionId,
      id: 'old',
      role: 'assistant',
      status: 'success',
      timestamp: 1,
      content: '{"next":[{"mcp":"canvas_apply_operations"}]}',
    };
    await storage.addMessage(old);
    await storage.addMessage({
      ...old,
      id: 'new',
      timestamp: 2,
      status: 'streaming',
      director: {
        version: 1,
        engine: 'codex',
        runId: 'run',
        boardId: 'canvas',
        approval: true,
        token: 'test-only',
        steps: [],
      },
    });
    const { data } = await exportEnvironmentData(false);
    const row = data.localForage.chatMessages.find(
      (item: any) => item.key === 'new'
    );
    const exported = JSON.stringify(row.value.director);
    row.value.director.approval = true;
    row.value.director.token = 'injected';
    await storage.deleteSession(sessionId);
    const backup = {
      ...data,
      settings: undefined,
      localStorage: {},
      kv: [],
      appDb: { config: [], workflows: [] },
      localForage: {
        chatSessions: data.localForage.chatSessions,
        chatMessages: data.localForage.chatMessages,
      },
    };
    for (let i = 0; i < 2; i++)
      await importEnvironmentData(backup, { mode: 'merge' });
    // A downgrade export knows only the readable chat message. Its stale
    // copy must not replace the director state already in this browser.
    const messages = await storage.getMessages(sessionId);
    await storage.updateMessage('new', {
      content: '已核对',
      director: {
        ...messages[1].director,
        state: 'completed',
        futureField: 'keep',
      },
    });
    row.value = { ...old, id: 'new' };
    await importEnvironmentData(backup, { mode: 'merge' });
    const preserved = await storage.getMessage('new');
    return { exported, messages, preserved };
  }, '/@fs' + workspaceRoot + '/packages/drawnix/src/services/');
  expect(result.exported).not.toMatch(/token|approval/);
  expect(result.preserved).toMatchObject({
    content: '已核对',
    director: { state: 'completed', futureField: 'keep' },
  });
  expect(result.messages).toHaveLength(2);
  expect(result.messages[0].director).toBeUndefined();
  expect(result.messages[1]).toMatchObject({
    director: { state: 'review', steps: [] },
    status: 'success',
  });
  expect(result.messages[1].content).toContain('待核对');
  expect(result.messages[1].director).not.toHaveProperty('approval');
  expect(result.messages[1].director).not.toHaveProperty('token');
  expect(
    (await boardChildren(page)).filter((e: any) => e.generationNode)
  ).toHaveLength(0);
});

test('导演按回执缩放、排序、连线、拒绝误删并在刷新后断线和删除', async ({
  page,
}) => {
  const posts: string[] = [];
  await page.route('**/*', (route) => {
    const request = route.request();
    if (
      request.method() === 'POST' &&
      new URL(request.url()).origin !== new URL(page.url()).origin
    ) {
      posts.push(request.url());
      return route.abort();
    }
    return route.fallback();
  });
  await prepare(page);
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      request.url().includes('director.example.test')
    )
      posts.push(request.url());
  });
  const install = (cleanup: boolean) =>
    page.evaluate(
      async ({ moduleUrl, cleanup }) => {
        const { chatService } = await import(/* @vite-ignore */ moduleUrl);
        let step = 0;
        let first: any, second: any, trash: any;
        chatService.sendChatMessage = async (
          _history: any,
          prompt: string,
          _files: any,
          callback: any
        ) => {
          const receipt = JSON.parse(
            prompt.slice(prompt.lastIndexOf('\n') + 1)
          );
          const elements = receipt.data?.elements ?? receipt.elements;
          const mutation = (kind: string, element: any) => ({
            kind,
            id: element.id,
            expectedVersion: element.version,
          });
          let operations: any[] = [];
          let read = false;
          if (
            step &&
            !receipt.success &&
            !(step === 6 && !cleanup && receipt.error.includes('连线'))
          )
            throw new Error(receipt.error);
          if (cleanup) {
            if (!step) {
              const line = elements.find(
                (item: any) => item.edgeKind === 'ordinary'
              );
              trash = elements.find(
                (item: any) => item.text === '移除测试文字'
              );
              operations = [
                mutation('disconnect', line),
                mutation('delete', trash),
              ];
            }
          } else {
            switch (step) {
              case 0:
                operations = [
                  {
                    kind: 'create_draft',
                    generationType: 'image',
                    x: 40,
                    y: 80,
                    prompt: '左侧图片卡',
                  },
                  {
                    kind: 'create_draft',
                    generationType: 'video',
                    x: 520,
                    y: 80,
                    prompt: '右侧视频卡',
                  },
                  { kind: 'create_text', x: 40, y: 420, text: '移除测试文字' },
                ];
                break;
              case 1:
                [first, second, trash] = elements;
                operations = [
                  { ...mutation('resize', first), width: 400, height: 260 },
                ];
                break;
              case 2:
                operations = [
                  {
                    kind: 'reorder',
                    ids: [second.id],
                    expectedVersions: { [second.id]: second.version },
                    position: 'back',
                  },
                ];
                break;
              case 3:
                read = true;
                break;
              case 4:
                first = elements.find((item: any) => item.id === first.id);
                second = elements.find((item: any) => item.id === second.id);
                operations = [
                  {
                    kind: 'connect',
                    sourceId: first.id,
                    sourceVersion: first.version,
                    targetId: second.id,
                    targetVersion: second.version,
                  },
                ];
                break;
              case 5:
                operations = [
                  mutation('delete', trash),
                  mutation('delete', first),
                ];
                break;
              case 6:
                if (receipt.success) throw new Error('未保护连线端点');
                break;
            }
          }
          step++;
          const next = read
            ? [{ mcp: 'canvas_read_context', args: {} }]
            : operations.length
            ? [{ mcp: 'canvas_apply_operations', args: { operations } }]
            : [];
          const text = JSON.stringify({
            content: cleanup ? '断开和删除已核实' : '图层与连线已核实',
            next,
          });
          callback({ type: 'content', content: text });
          callback({ type: 'done' });
          return text;
        };
      },
      {
        moduleUrl:
          '/@fs' +
          workspaceRoot +
          '/packages/drawnix/src/services/chat-service.ts',
        cleanup,
      }
    );
  const send = async (prompt: string, result: string) => {
    await page.locator('.enhanced-chat-input__textarea').fill(prompt);
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect(page.getByTestId('chat-drawer')).toContainText(result);
  };
  const snapshot = async () =>
    (await boardChildren(page)).map(
      (el: any) => el.generationNode?.prompt || el.type
    );
  const linked = ['右侧视频卡', '左侧图片卡', 'geometry', 'arrow-line'];
  const unlinked = linked.slice(0, 2);
  const history = async (action: 'undo' | 'redo', expected: string[]) => {
    await page.evaluate(
      (action) => (window as any).__drawnixBoard[action](),
      action
    );
    await expect.poll(snapshot).toEqual(expected);
  };
  await install(false);
  await send(
    '排好图片和视频卡，调整大小并连接，检查误删保护',
    '图层与连线已核实'
  );
  await expect.poll(snapshot).toEqual(linked);
  const [video, image, , line] = await boardChildren(page);
  expect(image.points).toEqual([
    [40, 80],
    [440, 340],
  ]);
  expect(line.source.boundId).toBe(image.id);
  expect(line.target.boundId).toBe(video.id);
  expect(image.generationNode.references).toEqual([]);
  expect(video.generationNode.references).toEqual([]);
  await expect(page.locator('[data-generation-node]')).toHaveCount(2);
  await history('undo', linked.slice(0, 3));
  await history('undo', ['左侧图片卡', '右侧视频卡', 'geometry']);
  await history('undo', ['左侧图片卡', '右侧视频卡', 'geometry']);
  expect((await boardChildren(page))[0].points).toEqual([
    [40, 80],
    [384, 304],
  ]);
  await history('redo', ['左侧图片卡', '右侧视频卡', 'geometry']);
  await history('redo', linked.slice(0, 3));
  await history('redo', linked);
  await page.waitForTimeout(1400);
  await page.reload();
  await expect.poll(snapshot).toEqual(linked);
  expect((await boardChildren(page))[1].points).toEqual(image.points);
  await install(true);
  await send('断开普通连线并移除测试文字', '断开和删除已核实');
  await expect.poll(snapshot).toEqual(unlinked);
  await history('undo', linked);
  await history('redo', unlinked);
  await page.waitForTimeout(1400);
  await page.reload();
  await expect.poll(snapshot).toEqual(unlinked);
  expect(posts).toEqual([]);
});

test('导演默认排版避开侧栏，箭头渲染与部分完成回执在刷新后保留', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1686, height: 940 });
  await prepare(page);
  await page.evaluate(async (moduleUrl) => {
    const { chatService } = await import(/* @vite-ignore */ moduleUrl);
    let step = 0;
    chatService.sendChatMessage = async (
      _history: unknown,
      prompt: string,
      _files: unknown,
      callback: (event: unknown) => void
    ) => {
      const receipt = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1));
      let content = '总结未按约定返回';
      if (step < 2) {
        if (!step && !receipt.visibleBounds) throw new Error('缺少可视区');
        const nodes = receipt.data?.elements;
        const operations = !step
          ? ['01 初春', '02 仲夏', '03 深秋'].map((text) => ({
              kind: 'create_text',
              text,
            }))
          : [0, 1].map((i) => ({
              kind: 'connect',
              sourceId: nodes[i].id,
              sourceVersion: nodes[i].version,
              targetId: nodes[i + 1].id,
              targetVersion: nodes[i + 1].version,
              marker: 'arrow',
            }));
        content =
          '```json\n' +
          JSON.stringify({
            content: '分镜',
            next: [{ mcp: 'canvas_apply_operations', args: { operations } }],
          }) +
          '\n```';
      }
      step++;
      callback({ type: 'content', content });
      callback({ type: 'done' });
      return content;
    };
  }, '/@fs' + workspaceRoot + '/packages/drawnix/src/services/chat-service.ts');
  await page
    .locator('.enhanced-chat-input__textarea')
    .fill('创建三个节点并按顺序用箭头连接');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  const drawer = page.getByTestId('chat-drawer');
  await expect(drawer).toContainText('2 批编辑已应用');
  await expect(page.locator('.enhanced-chat-input__textarea')).toHaveValue('');
  const nodes = await boardChildren(page);
  expect(nodes).toHaveLength(5);
  const edge = (id: string) =>
    page.locator(
      `g[plait-data-id="${id}"] path[stroke-linejoin="round"][fill]:not([fill="none"])`
    );
  for (const node of nodes.slice(0, 3)) {
    const group = page.locator(`g[plait-data-id="${node.id}"]`);
    await expect(group).toBeVisible();
    const box = (await group.boundingBox())!;
    const toolbar = (await page.getByTestId('unified-toolbar').boundingBox())!;
    const navigation = (await page
      .getByTestId('view-navigation')
      .boundingBox())!;
    expect(box.x).toBeGreaterThan(toolbar.x + toolbar.width);
    expect(box.y).toBeGreaterThan(navigation.y + navigation.height);
    expect(box.x + box.width).toBeLessThan((await drawer.boundingBox())!.x);
    expect(box.y + box.height).toBeLessThan(940);
  }
  for (const line of nodes.slice(3)) {
    expect(line.target.marker).toBe('arrow');
    await expect(edge(line.id)).toBeVisible();
  }
  await page.screenshot({ path: testInfo.outputPath('visible-arrows.png') });
  await page.evaluate(() => (window as any).__drawnixBoard.undo());
  await expect.poll(async () => (await boardChildren(page)).length).toBe(3);
  await page.evaluate(() => (window as any).__drawnixBoard.redo());
  await expect(edge(nodes[3].id)).toBeVisible();
  await page.waitForTimeout(1400);
  await page.reload();
  for (const line of nodes.slice(3)) await expect(edge(line.id)).toBeVisible();
  await expect(drawer).toContainText('2 批编辑已应用');
  expect(
    (await boardChildren(page)).map((node: { id: string }) => node.id)
  ).toEqual(nodes.map((node: { id: string }) => node.id));
});

test('@production 缺少供应商配置时保留创作输入且不会自动提交', async ({
  page,
  baseURL,
}) => {
  const posts: string[] = [];
  const appOrigin = new URL(baseURL!).origin;
  await page.route(/^https:\/\//, (route) => {
    if (new URL(route.request().url()).origin === appOrigin)
      return route.fallback();
    if (
      route.request().method() === 'POST' &&
      route.request().url().includes('/chat/completions')
    )
      posts.push('chat');
    return route.fulfill({ json: { success: true, data: [] } });
  });
  await prepare(page, false);
  const input = page.locator('.enhanced-chat-input__textarea');
  const original = '保留这段未发送的创作说明';
  await input.fill(original);
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect(page.getByRole('button', { name: '新增供应商' })).toBeVisible();
  await expect(input).toHaveValue(original);
  await page.locator('.winbox:has(.settings-dialog__nav) .wb-close').click();
  await expect(page.getByRole('button', { name: '新增供应商' })).toBeHidden();
  await expect(input).toHaveValue(original);
  expect(posts).toEqual([]);
  expect(await boardChildren(page)).toHaveLength(0);
});

for (const finishReason of ['stop', 'length']) {
  test(`@production 供应商完整响应与实际选择的模型一致，结束原因 ${finishReason}`, async ({
    consoleLogs, page,
  }) => {
    if (finishReason === 'length') consoleLogs.expectedErrors.push(/^\[useChatHandler\] Stream error: Error: 本轮未执行画布操作。模型未正常结束响应，已停止本轮操作。\n/);
    await prepare(page);
    const selector = page
      .getByTestId('chat-drawer')
      .getByRole('button', { name: '选择模型' });
    await expect(selector).toHaveText(/\S/);
    const model = (await selector.innerText()).trim();
    const calls: Array<{ model: string; stream: boolean }> = [];
    await page.route('**/chat/completions*', async (route) => {
      const body = route.request().postDataJSON();
      calls.push({ model: body.model, stream: body.stream });
      const content =
        (calls.length === 1 ? '我会先按原要求创建。' : '') +
        JSON.stringify({
          content: calls.length === 1 ? '创建文字' : '校验完成',
          next:
            calls.length === 1
              ? [
                  {
                    mcp: 'canvas_apply_operations',
                    args: {
                      operations: [{ kind: 'create_text', text: '验收文字' }],
                    },
                  },
                ]
              : [],
        });
      await route.fulfill({
        json: {
          choices: [
            {
              finish_reason: finishReason,
              message: { role: 'assistant', content },
            },
          ],
        },
      });
    });
    await page
      .locator('.enhanced-chat-input__textarea')
      .fill('只创建一个验收文字节点');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    const stopped = finishReason === 'stop';
    await expect(page.getByTestId('chat-drawer')).toContainText(
      stopped ? '校验完成' : '模型未正常结束响应'
    );
    expect(calls).toEqual(
      Array(stopped ? 2 : 1).fill({ model, stream: false })
    );
    expect(await boardChildren(page)).toHaveLength(stopped ? 1 : 0);
  });
}

test('@production 供应商说明换行后只创建两份草稿，读回和刷新不会提交媒体', async ({
  page,
}) => {
  await prepare(page);
  const drafts = [
    { generationType: 'image', prompt: '晨光下的工作台，铅笔与白纸' },
    { generationType: 'video', prompt: '镜头从铅笔缓慢推向完成的草图' },
  ];
  const replies = [
    '我会只新增两份草稿，不提交媒体生成；随后读取画布确认总数。\n' +
      JSON.stringify({
        content: '新增图片与视频草稿',
        next: [
          {
            mcp: 'canvas_apply_operations',
            args: {
              operations: drafts.map((draft) => ({
                kind: 'create_draft',
                ...draft,
              })),
            },
          },
        ],
      }),
    // Replay the echoed read with a newline between the two copies.
    JSON.stringify({
      content: '正在查询包含「铅笔」的画布元素。',
      next: [{ mcp: 'canvas_read_context', args: { query: '铅笔' } }],
    })
      .concat('\n')
      .repeat(2),
    JSON.stringify({ content: '双草稿已读回', next: [] }),
  ];
  const unexpectedPosts: string[] = [];
  const requests: string[] = [];
  await page.route('**/*', async (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    const url = new URL(request.url());
    if (url.href !== 'https://director.example.test/v1/chat/completions') {
      unexpectedPosts.push(url.pathname);
      return route.abort();
    }
    const content = replies[requests.length];
    const { messages } = request.postDataJSON();
    const last = messages.at(-1).content;
    requests.push(
      typeof last === 'string'
        ? last
        : last.find((part: { type: string }) => part.type === 'text').text
    );
    if (!content) return route.abort();
    return route.fulfill({
      json: {
        choices: [
          {
            finish_reason: 'stop',
            message: { role: 'assistant', content },
          },
        ],
      },
    });
  });
  await page
    .locator('.enhanced-chat-input__textarea')
    .fill('只建图片和视频草稿，读回核对');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  const drawer = page.getByTestId('chat-drawer');
  await expect(drawer).toContainText('双草稿已读回');
  await expect(drawer).toContainText('✓ 读取画布');
  const created = await boardChildren(page);
  expect(created).toHaveLength(2);
  expect(created).toMatchObject(
    drafts.map((generationNode) => ({ generationNode }))
  );
  expect(created[0].points).not.toEqual(created[1].points);
  const receipt = JSON.parse(
    requests[2].slice(requests[2].lastIndexOf('\n') + 1)
  );
  expect(receipt.success).toBe(true);
  expect(receipt.data.elements).toMatchObject(
    drafts.map(({ generationType, prompt }, i) => ({
      id: created[i].id,
      type: `${generationType}_draft`,
      text: prompt,
    }))
  );
  await page.waitForTimeout(1400); // Allow the debounced board save to complete.
  await page.reload();
  await expect(drawer.getByRole('button', { name: '检查并生成' })).toHaveCount(
    2
  );
  const restored = await boardChildren(page);
  expect(restored).toHaveLength(2);
  expect(restored).toMatchObject(
    created.map(({ id, points, generationNode }) => ({
      id,
      points,
      generationNode,
    }))
  );
  expect(requests).toHaveLength(3);
  expect(unexpectedPosts).toEqual([]);
});

test('延迟恢复会话期间保护已选会话和未发送的创作草稿', async ({ page }) => {
  await prepare(page);
  const moduleUrl =
    '/@fs' +
    workspaceRoot +
    '/packages/drawnix/src/services/chat-storage-service.ts';
  const input = page.locator('.enhanced-chat-input__textarea');
  await expect(input).toBeEditable();
  const id = await page.evaluate(async (url) => {
    const { chatStorageService: storage } = await import(
      /* @vite-ignore */ url
    );
    const session = await storage.createSession();
    await storage.updateSession(session.id, { draftInput: '原有分镜草稿' });
    await storage.createSession();
    storage.setDrawerState({ isOpen: true, activeSessionId: session.id });
    return session.id;
  }, moduleUrl);
  // Hold the list result, without replacing IndexedDB or writing fake session data.
  await page.route('**/services/chat-storage-service.ts*', async (route) => {
    const response = await route.fetch();
    const body =
      (await response.text()) +
      `
      const originalRead = chatStorageService.getAllSessions;
      const gate = new Promise(resolve => window.addEventListener('test-release-sessions', resolve, { once: true }));
      chatStorageService.getAllSessions = async () => {
        const sessions = await originalRead();
        document.documentElement.dataset.sessionsHeld = 'true';
        await gate;
        return sessions;
      };
    `;
    await route.fulfill({ response, body });
  });
  await page.reload();
  await page.waitForFunction(
    () => document.documentElement.dataset.sessionsHeld === 'true'
  );
  await expect(input).toBeDisabled();
  await expect(
    page.getByRole('button', { name: '新对话', exact: true })
  ).toBeDisabled();
  const selected = await page.evaluate(() => {
    const state = JSON.parse(
      localStorage.getItem('aitu:chat:drawer-state') || '{}'
    );
    window.dispatchEvent(new Event('test-release-sessions'));
    return state.activeSessionId;
  });
  expect(selected).toBe(id);
  await expect(input).toBeEditable();
  await expect(input).toHaveValue('原有分镜草稿');
  await input.fill('继续调整分镜');
  await expect(page.getByTestId('drawer-ai-send-btn')).toBeEnabled();
  await expect
    .poll(() =>
      page.evaluate(
        async ({ id, moduleUrl }) => {
          const { chatStorageService: storage } = await import(
            /* @vite-ignore */ moduleUrl
          );
          return (await storage.getSession(id))?.draftInput;
        },
        { id, moduleUrl }
      )
    )
    .toBe('继续调整分镜');
});
