import { test, expect } from '@playwright/test';

for (const width of [390, 768, 769, 900, 1024, 1025, 1440]) {
  test(`download and community entries remain accessible at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => {
      window.open = (url, target, features) => {
        (window as any).__downloadOpen = { url, target, features };
        return null;
      };
    });
    await page.goto('/');
    const dialog = page.getByRole('dialog', { name: '下载兔子助手', exact: true });
    const trigger = page.getByTestId('toolbar-resources');
    await expect(trigger).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await trigger.click();
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__downloadOpen)).toEqual({
      url: 'https://tuziapi.github.io/tuzi-switch/#td-r0-downloads',
      target: '_blank',
      features: 'noopener,noreferrer',
    });
    await page.reload();
    await expect(trigger).toBeVisible();
    await expect(dialog).toHaveCount(0);

    if (width <= 1024) {
      await page.getByRole('button', { name: '展开工具栏', exact: true }).click();
      await expect(trigger).toBeVisible();
      await trigger.click();
      await expect(dialog).toHaveCount(0);
      expect(await page.evaluate(() => (window as any).__downloadOpen?.url)).toBe(
        'https://tuziapi.github.io/tuzi-switch/#td-r0-downloads'
      );
    }

    await page.getByTestId('toolbar-feedback').click();
    const community = page.locator('.feedback-qrcode-content');
    await expect(community.getByAltText('用户反馈群二维码')).toBeVisible();
    const follow = community.getByRole('link', { name: /关注 @shuidiyuAI/ });
    await expect(follow).toBeVisible();
    await expect(follow).toHaveAttribute('href', 'https://x.com/shuidiyuAI');
    const bounds = await community.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
  });
}
