import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/test-base';

const menu = (page: Page) => page.getByRole('menu', { name: '画布创建菜单' });
const nodes = (page: Page) =>
  page.evaluate(() =>
    JSON.parse(JSON.stringify((window as any).__drawnixBoard.children))
  );

async function openMenu(page: Page, x: number, y: number) {
  await page.mouse.click(x, y, { button: 'right' });
  await expect(menu(page)).toBeVisible();
}
async function addSource(page: Page) {
  await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .map((e) => e.name)
      .find((name) => name.includes('/@plait_core.js'));
    if (!url) throw new Error('Missing Plait core');
    const core = await import(/* @vite-ignore */ url);
    const board = (window as any).__drawnixBoard;
    const point = core.toViewBoxPoint(board, core.toHostPoint(board, 350, 180));
    core.Transforms.insertNode(
      board,
      {
        id: 'menu-source',
        type: 'image',
        url: '/logo-tuzi.png',
        angle: 0,
        points: [point, [point[0] + 120, point[1] + 100]],
      },
      [board.children.length]
    );
  });
  await expect
    .poll(async () =>
      (await nodes(page)).some((e: any) => e.id === 'menu-source')
    )
    .toBe(true);
}

async function openSourceMenu(page: Page) {
  const source = page.locator('g[plait-data-id="menu-source"]');
  await expect(source).toBeVisible();
  const rect = await source.boundingBox();
  if (!rect) throw new Error('Source image has no visible bounds');
  await openMenu(page, rect.x + rect.width / 2, rect.y + rect.height / 2);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('ai-input-textarea')).toBeVisible({
    timeout: 30000,
  });
  await expect
    .poll(() => page.evaluate(() => !!(window as any).__drawnixBoard))
    .toBe(true);
  const dismissInspiration = page.getByRole('button', { name: '不再提示' });
  if (await dismissInspiration.isVisible().catch(() => false))
    await dismissInspiration.click();
});

test('文字提交、撤销、重做和刷新恢复', async ({ page }) => {
  await openMenu(page, 450, 200);
  await page.getByRole('menuitem', { name: '文字', exact: true }).click();
  const editor = page.getByRole('textbox', { name: '画布文字' });
  await editor.fill('右键文字撤销回归');
  await page.mouse.click(800, 200);
  const hasText = async () =>
    (await nodes(page)).some((e: any) =>
      JSON.stringify(e.text).includes('右键文字撤销回归')
    );
  await expect.poll(hasText).toBe(true);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(hasText).toBe(false);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(hasText).toBe(true);
  await page.waitForTimeout(1200);
  await page.reload();
  await expect(page.getByTestId('ai-input-textarea')).toBeVisible();
  await expect.poll(hasText).toBe(true);
});

test('图片引用、空白节点、文字预填和快捷编辑', async ({ page }, testInfo) => {
  await addSource(page);
  await openSourceMenu(page);
  await expect(menu(page)).toContainText('引用此图片');
  await page.screenshot({
    path: testInfo.outputPath('image-context-menu.png'),
  });
  await page.getByRole('menuitem', { name: '图片', exact: true }).click();
  await expect
    .poll(
      async () =>
        (await nodes(page)).filter((e: any) => e.generationNode).length
    )
    .toBe(1);
  const draft = (await nodes(page)).find((e: any) => e.generationNode);
  expect(draft.generationNode.references[0].sourceElementId).toBe(
    'menu-source'
  );
  await openSourceMenu(page);
  await page.getByRole('menuitem', { name: '视频', exact: true }).click();
  const video = (await nodes(page)).find(
    (e: any) => e.generationNode?.generationType === 'video'
  );
  expect(video.generationNode.references[0].sourceElementId).toBe(
    'menu-source'
  );
  expect(video.points).not.toEqual(draft.points);

  // A previously selected image must not become an implicit reference at a blank point.
  await page.locator('g[plait-data-id="menu-source"]').click();
  await openMenu(page, 950, 120);
  await expect(menu(page)).toContainText('创建画布节点');
  await page.getByRole('menuitem', { name: '图片', exact: true }).click();
  await expect
    .poll(async () =>
      (
        await nodes(page)
      ).some(
        (e: any) =>
          e.generationNode?.generationType === 'image' &&
          e.generationNode.references.length === 0
      )
    )
    .toBe(true);

  await openSourceMenu(page);
  await page.getByRole('menuitem', { name: '文字', exact: true }).click();
  await expect(page.getByTestId('ai-input-textarea')).toBeFocused();
  await expect(
    page.getByTestId('ai-input-bar').locator('img').first()
  ).toBeVisible();
  await openSourceMenu(page);
  await page.getByRole('menuitem', { name: '快捷编辑', exact: true }).click();
  await expect(page.locator('.image-editor')).toBeVisible();
});

test('键盘导航与窄窗口边缘菜单', async ({ page }, testInfo) => {
  await addSource(page);
  await page.setViewportSize({ width: 740, height: 360 });
  await page.waitForTimeout(300);
  // The compact composer has a transparent hit area above its visible card.
  // Target actual canvas beside the top-right edge rather than that UI overlay.
  await expect.poll(() => page.evaluate(() => !!document.elementFromPoint(700, 100)?.closest('.board-host-svg, .plait-board-container')), {timeout:15000}).toBe(true);
  await openMenu(page, 700, 100);
  const rect = await menu(page).boundingBox();
  expect(rect!.x).toBeGreaterThanOrEqual(8);
  expect(rect!.y).toBeGreaterThanOrEqual(8);
  expect(rect!.x + rect!.width).toBeLessThanOrEqual(732);
  expect(rect!.y + rect!.height).toBeLessThanOrEqual(352);
  await expect(
    page.getByRole('menuitem', { name: '文字', exact: true })
  ).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(
    page.getByRole('menuitem', { name: '图片', exact: true })
  ).toBeFocused();
  await page.keyboard.press('End');
  await expect(
    page.getByRole('menuitem', { name: '普通连线', exact: true })
  ).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('edge-context-menu.png') });
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
});

test('普通连线可以拖动创建', async ({ page }) => {
  await openMenu(page, 450, 200);
  await page.getByRole('menuitem', { name: '普通连线', exact: true }).click();
  await page.mouse.move(450, 100);
  await page.mouse.down();
  await page.mouse.move(650, 170, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(async () =>
      (await nodes(page)).some((e: any) => e.type === 'arrow-line')
    )
    .toBe(true);
  expect((await nodes(page)).some((e: any) => e.generationNode)).toBe(false);
});

test('生成草稿可以单次撤销、重做并在刷新后恢复', async ({ page }) => {
  const initialDraftIds = (await nodes(page))
    .filter((e: any) => e.generationNode)
    .map((e: any) => e.id)
    .sort();
  await openMenu(page, 450, 140);
  await page.getByRole('menuitem', { name: '图片', exact: true }).click();
  const drafts = async () =>
    (await nodes(page)).filter((e: any) => e.generationNode);
  await expect.poll(async () => (await drafts()).length).toBe(1);
  const original = (await drafts())[0];
  expect(original.generationNode).toMatchObject({
    version: 1,
    generationType: 'image',
    references: [],
  });
  await page.mouse.click(80, 650);
  await page.keyboard.press('ControlOrMeta+z');
  await expect
    .poll(async () => (await drafts()).map((e: any) => e.id).sort())
    .toEqual(initialDraftIds);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect
    .poll(async () => (await drafts()).map((e: any) => e.id).sort())
    .toEqual([...initialDraftIds, original.id].sort());
  await page.waitForTimeout(1200);
  await page.reload();
  await expect(page.getByTestId('ai-input-textarea')).toBeVisible();
  await expect
    .poll(async () => (await drafts()).map((e: any) => e.id).sort())
    .toEqual([...initialDraftIds, original.id].sort());
  expect((await drafts())[0].generationNode).toEqual(original.generationNode);
});

test('菜单打开后图片被删除时，不创建失效引用', async ({ page }) => {
  await addSource(page);
  await openSourceMenu(page);
  await expect(menu(page)).toContainText('引用此图片');
  await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .map((e) => e.name)
      .find((name) => name.includes('/@plait_core.js'));
    if (!url) throw new Error('Missing Plait core');
    const core = await import(/* @vite-ignore */ url);
    const board = (window as any).__drawnixBoard;
    const index = board.children.findIndex((e: any) => e.id === 'menu-source');
    core.Transforms.removeNode(board, [index]);
  });
  await page.getByRole('menuitem', { name: '图片', exact: true }).click();
  await expect(menu(page)).toBeHidden();
  await expect(
    page.getByText('参考图已删除或不可用，请重新选择')
  ).toBeVisible();
  expect((await nodes(page)).some((e: any) => e.generationNode)).toBe(false);
});
