import { test, expect } from '../fixtures/test-base';

for (const width of [320, 360, 390, 768]) {
  test(`@production 手机首次打开可进入、关闭和重新进入对话 ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() => {
      localStorage.setItem('opentu-canvas-resources-2026-10-seen', 'true');
      localStorage.setItem(
        'opentu:announcement-dismissed:muse-video-2-0',
        'true'
      );
    });
    await page.goto('/');
    await expect(page.getByTestId('ai-input-textarea')).toBeVisible({
      timeout: 30000,
    });
    const trigger = page.getByRole('button', { name: '展开对话', exact: true });
    await expect(trigger).toBeVisible();
    const box = await trigger.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    await trigger.click();
    await expect(page.getByTestId('chat-drawer')).toBeVisible();
    await page.getByRole('button', { name: '关闭对话', exact: true }).click();
    await expect(page.getByTestId('chat-drawer')).toBeHidden();
    await trigger.click();
    await expect(page.getByTestId('chat-drawer')).toBeVisible();
  });
}
