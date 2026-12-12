import { test, expect, type Page } from '@playwright/test';

async function question(page: Page, text: string) {
  await page.locator('textarea').first().fill(text);
  await page.getByRole('button', { name: '发送', exact: true }).click();
}

test('Pages serves the edge JSON response and the workspace', async ({ page, request }) => {
  const r = await request.get('/api/research/health');
  expect(r.ok()).toBeTruthy();
  expect(r.headers()['content-type']).toContain('application/json');
  expect(await r.json()).toMatchObject({ ok: true, service: 'scholar-weave-edge' });
  await page.goto('/');
  await expect(page.locator('textarea').first()).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBeTruthy();
});

test('a made-up claim stays out of the answer and clipboard', async ({ page }) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'test' } }),
  );
  await page.route('**/api/research/agent/stream', (r) =>
    r.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"delta":"Invented measurement 9531 [999]."}\n\ndata: [DONE]\n\n',
    }),
  );
  await page.goto('/');
  await expect(page.getByText('test', { exact: true }).first()).toBeAttached();
  await question(page, 'Transformer WMT BLEU');
  await expect(page.getByText(/草稿已隔离/)).toBeVisible();
  await expect(page.getByText(/Invented measurement/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: '复制回答' })).toHaveCount(0);
  await question(page, 'ZyxyxQuarkFooBar');
  await expect(page.getByText('缺少本地证据', { exact: true })).toBeVisible();
});

test('a CSV attachment gives a local calculation and a real table', async ({ page }) => {
  await page.goto('/');
  await page
    .locator('input[type=file][accept*="csv"]')
    .first()
    .setInputFiles({
      name: 'Latency.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Method,Latency_ms\nFast,10\nSlow,90\n'),
    });
  await expect(page.getByRole('button', { name: '移除 CSV 附件' })).toContainText('Latency.csv');
  await question(page, '计算 CSV 平均延迟');
  await expect(page.getByRole('cell', { name: '50', exact: true })).toBeVisible();
});
