// Run against an explicitly supplied isolated test site. No generation requests.
const fs = require('node:fs');
const { chromium, firefox, webkit, expect } = require('@playwright/test');

let origin;
let key;
try {
  const site = new URL(process.env.TEST_SITE_ORIGIN);
  if (!['http:', 'https:'].includes(site.protocol) || site.username || site.password) {
    throw new Error('Invalid test site');
  }
  origin = site.origin;
  ({ key } = JSON.parse(fs.readFileSync(process.env.TEST_SITE_CREDENTIAL_FILE, 'utf8')));
  if (typeof key !== 'string' || !key) throw new Error('Missing test credential');
} catch {
  // JSON.parse errors can echo the credential file's contents.
  console.error('Invalid test-site configuration or credential file.');
  process.exit(1);
}
const browserName = process.env.TEST_SITE_BROWSER || 'chrome';
if (!['chrome', 'firefox', 'webkit'].includes(browserName)) {
  throw new Error('TEST_SITE_BROWSER must be chrome, firefox, or webkit');
}
const output = process.env.TEST_SITE_OUTPUT || '/tmp/opentu-test-site-pricing.json';
const report = { origin, browserName, quotes: [], forwardedRequests: [], blockedRequests: [], networkErrors: [], pageErrors: [] };
const redact = (value) => JSON.stringify(value).split(key).join('[REDACTED]');

(async () => {
  const browser = await (browserName === 'webkit' ? webkit : browserName === 'firefox' ? firefox : chromium)
    .launch(browserName === 'chrome' ? { channel: 'chrome' } : {});
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 1000 } });
  let page;
  try {
    await context.route('**/*', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      let response;
      const abort = () => route.abort('blockedbyclient').catch(() => {});
      try {
        const quote = url.origin === origin && url.pathname === '/api/pricing/estimate' && req.method() === 'POST';
        const read = url.origin === origin && ['GET', 'HEAD'].includes(req.method());
        if (['data:', 'blob:'].includes(url.protocol)) return await route.continue();
        if (quote || read) {
          report.forwardedRequests.push({ path: url.pathname, method: req.method() });
          response = await route.fetch({ maxRedirects: 0 });
          if (response.status() >= 300 && response.status() < 400) {
            report.blockedRequests.push({ origin: url.origin, path: url.pathname, method: req.method(), reason: 'redirect' });
            return await abort();
          }
          await route.fulfill({ response });
          return;
        }
        report.blockedRequests.push({ origin: url.origin, path: url.pathname, method: req.method() });
        await abort();
      } catch {
        // Playwright request errors can include Authorization in their call log.
        // Never allow the original error to escape this asynchronous callback.
        report.networkErrors.push({ path: url.pathname, method: req.method(), reason: 'request-failed' });
        await abort();
      } finally {
        if (response) await response.dispose().catch(() => {
          report.networkErrors.push({ path: url.pathname, method: req.method(), reason: 'response-cleanup-failed' });
        });
      }
    });
    page = await context.newPage();
    page.on('pageerror', (error) => report.pageErrors.push(error.message));
    await page.addInitScript(({ key, origin }) => {
      localStorage.setItem('opentu-canvas-resources-2026-10-seen', 'true');
      if (localStorage.getItem('release-pricing-seeded')) return;
      localStorage.setItem('release-pricing-seeded', '1');
      const modelId = 'gpt-image-2.5-1k';
      const profileId = 'release-qa';
      const modelRef = { profileId, modelId };
      localStorage.setItem('drawnix_settings', JSON.stringify({
        gemini: { apiKey: '', baseUrl: origin + '/v1' },
        providerProfiles: [{
          id: profileId, name: 'Release QA', providerType: 'openai-compatible',
          authType: 'bearer', apiKey: key, baseUrl: origin + '/v1', enabled: true,
          imageApiCompatibility: 'tuzi-gpt-image', pricingUrl: origin + '/api/pricing',
          pricingGroup: 'default', cnyPerUsd: 0.7,
          capabilities: { supportsModelsEndpoint: true, supportsImage: true, supportsVideo: true,
            supportsText: true, supportsAudio: false, supportsTools: false },
        }],
        providerCatalogs: [{ profileId, discoveredAt: Date.now(), lastAutoRefreshVersion: '1.2.30',
          sourceBaseUrl: origin + '/v1', selectedModelIds: [modelId],
          discoveredModels: [{ id: modelId, label: 'GPT Image QA', type: 'image', vendor: 'openai' }] }],
        invocationPresets: [{ id: 'default', name: 'Default', isDefault: true,
          image: { defaultModelRef: modelRef }, text: { defaultModelRef: null },
          video: { defaultModelRef: null }, audio: { defaultModelRef: null } }],
        activePresetId: 'default',
      }));
      localStorage.setItem('ai_model_selection_cache', JSON.stringify({ image: {
        modelId, profileId, providerIdHint: null, vendorHint: 'openai', updatedAt: Date.now(),
      } }));
      localStorage.setItem('aitu_ai_input_preferences', JSON.stringify({
        generationType: 'image', selectedModel: modelId, selectedParams: { size: '1024x1024' },
        selectedCount: 1, selectedSkillId: 'auto', modeVersion: 2,
      }));
    }, { key, origin });
    const waitQuote = (count) => page.waitForResponse((response) => {
      if (response.url() !== origin + '/api/pricing/estimate') return false;
      return response.request().postDataJSON()?.request_count === count;
    }, { timeout: 30000 }).catch((error) => error);
    const recordQuote = async (response, count) => {
      if (response instanceof Error) throw response;
      expect((await response.request().allHeaders()).authorization === `Bearer ${key}`).toBe(true);
      expect(response.status()).toBe(200);
      const payload = await response.json();
      expect(payload.success).toBe(true);
      expect(payload.data).toMatchObject({ available: true, model: 'gpt-image-2.5-1k', request_count: count });
      report.quotes.push({ status: response.status(), count, amount: payload.data.amount_cny, quota: payload.data.quota });
      const text = '¥' + payload.data.amount_cny.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
      await expect(page.getByTestId('generation-cost-estimate').locator('summary')).toContainText(text);
      return payload.data;
    };
    const first = waitQuote(1);
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('ai-input-textarea')).toBeVisible({ timeout: 45000 });
    const firstQuote = await recordQuote(await first, 1);
    for (const name of ['不再提示', '知道了']) {
      const button = page.getByRole('button', { name, exact: true });
      if (await button.isVisible().catch(() => false)) await button.click();
    }
    await page.getByTestId('ai-input-textarea').fill('报价验收：蓝色陶瓷兔子');
    const second = waitQuote(2);
    await page.locator('.count-dropdown__trigger:visible').click();
    await page.locator('.count-dropdown__item').filter({ hasText: /^2个$/ }).click();
    const secondQuote = await recordQuote(await second, 2);
    expect(secondQuote.quota).toBe(firstQuote.quota * 2);
    const reloaded = waitQuote(2);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await recordQuote(await reloaded, 2);
    await expect(page.locator('.count-dropdown__trigger:visible')).toContainText('2');
    await page.getByTestId('generation-cost-estimate').locator('summary').click();
    await expect(page.getByTestId('generation-cost-estimate')).toContainText('网关报价');
    await page.screenshot({ path: output.replace(/\.json$/, '.png') });
    expect(report.pageErrors).toEqual([]);
    expect(report.networkErrors).toEqual([]);
    expect(report.forwardedRequests.filter((request) => !['GET', 'HEAD'].includes(request.method))
      .every((request) => request.method === 'POST' && request.path === '/api/pricing/estimate')).toBe(true);
    report.passed = true;
  } catch (error) {
    report.passed = false;
    report.error = error.message;
    if (page) report.visibleText = await page.locator('body').innerText().catch(() => 'page closed');
    process.exitCode = 1;
  } finally {
    for (const resource of [context, browser]) {
      await resource.close().catch(() => {
        report.passed = false;
        report.error = 'Browser cleanup failed';
        process.exitCode = 1;
      });
    }
    fs.writeFileSync(output, redact(report), { mode: 0o600 });
    console.log(redact({ passed: report.passed, quotes: report.quotes, error: report.error }));
  }
})().catch(() => {
  // Keep startup/report failures from printing credential-bearing request logs.
  console.error('Test-site pricing validation failed; no raw error was logged.');
  process.exitCode = 1;
});
