import { expect, test } from '@playwright/test';
import { fixture } from './pdf-fixture';

test.use({ serviceWorkers: 'block' });
const route = '**/api/research/arxiv/pdf?*';
const file = fixture('Original', [
  Array.from(
    { length: 12 },
    (_, i) => 'Synthetic paper for retry: sample statement ' + i + ' not an original observation.',
  ),
]);

test.beforeEach(async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.route('**/api/research/agent/**', (r) => r.abort());
  await page.goto('/');
  await page.getByLabel('输入科研目标或问题').fill('保留这条草稿');
  await page.getByRole('button', { name: /论文矛盾检测/ }).click();
});

test('a slow original can be cancelled, retried and dismissed in place', async ({ page }) => {
  const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
  const load = panel.getByRole('button', { name: '载入原件核对' });
  const cancel = panel.getByRole('button', { name: '取消载入' });
  const retry = panel.getByRole('button', { name: '重新载入' });
  let attempts = 0;
  await page.route(route, async (r) => {
    attempts++;
    if (attempts === 2) await r.fulfill({ status: 503 });
  });
  await load.focus();
  await expect(load).toBeFocused();
  const aborted = page.waitForEvent('requestfailed', (r) => r.url().includes('/arxiv/pdf?'));
  await page.keyboard.press('Enter');
  await expect.poll(() => attempts).toBe(1);
  await expect(cancel).toBeFocused();
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await expect(panel.getByText('正在下载原件…')).toBeInViewport();
  await page.keyboard.press('Enter');
  await aborted;
  await expect(panel).toContainText('已取消载入');
  await expect(retry).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel).toContainText('未载入 · 503');
  await expect(panel).toContainText('示例摘录 · 非原件');
  await expect(retry).toBeFocused();
  await expect(retry).toBeInViewport({ ratio: 1 });
  await retry.click();
  await expect.poll(() => attempts).toBe(3);
  await panel.getByRole('button', { name: '返回示例首页' }).click();
  await expect(page.getByRole('button', { name: /论文矛盾检测/ })).toBeFocused();
  await expect(page.getByLabel('输入科研目标或问题')).toHaveValue('保留这条草稿');
  await expect(page.locator('.reader-lines')).toHaveCount(0);
});

test('unreadable proxy payload is not cached; a retry can reach the reader', async ({ page }) => {
  let attempts = 0;
  await page.route(route, (r) =>
    r.fulfill({
      contentType: 'application/pdf',
      body: ++attempts === 1 ? 'bad gateway' : file.buffer,
    }),
  );
  const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
  const record = panel.getByRole('button', { name: /载入原件并定位/ }).first();
  await record.click();
  await expect(panel).toContainText('未载入');
  await expect(record).toBeFocused();
  await panel.getByRole('button', { name: '重新载入' }).click();
  await expect(page.locator('.reader-line').first()).toContainText('Synthetic paper');
  await expect(page.getByText('原件已载入，未能定位相同数值，请核对原文。').first()).toBeAttached();
  await expect(panel.getByText('引用到草稿')).toHaveCount(0);
  expect(attempts).toBe(2);
  await expect(page.getByLabel('输入科研目标或问题')).toHaveValue('保留这条草稿');
});
