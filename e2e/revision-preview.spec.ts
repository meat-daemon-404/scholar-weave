import { test, expect } from '@playwright/test';
import { fixture } from './pdf-fixture';

test.use({ serviceWorkers: 'block' });
test('the opening revision shows both source lines and follows the physical PDFs across a swap', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.route('**/api/research/agent/**', (r) => r.abort());
  await page.goto('/');
  const version = (id: number, accuracy: number) =>
    fixture('Study of model accuracy on benchmark sets and held out data 2405.00123v' + id, [
      ['Comparison', 'Abstract', 'Model B accuracy was 84%.'],
      ['Results', 'Model B accuracy was ' + accuracy + '%.'],
    ]);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入我的论文' }).click();
  await (await chooser).setFiles([version(1, 87), version(2, 86)]);
  await page
    .getByRole('button', { name: isMobile ? '发现相似文献，查看对比' : '查看差异', exact: true })
    .click();
  const preview = page.getByRole('region', { name: '首处修订摘录' });
  const citations = preview.getByRole('button');
  await expect(citations).toHaveCount(2);
  await expect(citations.nth(0)).toContainText('Model B accuracy was 87%.');
  await expect(citations.nth(1)).toContainText('Model B accuracy was 86%.');
  await expect(preview.locator('mark')).toHaveText(['7', '6']);
  for (const [index, reading] of ['87%', '86%'].entries()) {
    const citation = citations.nth(index);
    await expect(citation).toBeInViewport({ ratio: 1 });
    await citation.press('Enter');
    const context = page.getByRole('region', { name: '引用上下文' });
    await expect(context.locator('[aria-current=location]')).toContainText(reading);
    await expect(context.getByRole('region', { name: /PDF 原件第 2 页，.*高亮/ })).toBeVisible();
    await page.getByRole('button', { name: '返回版本对比' }).click();
    await expect(citation).toBeFocused();
  }
  await page.getByRole('button', { name: '交换对比版本' }).click();
  await expect(preview.locator('mark')).toHaveText(['6', '7']);
  await expect(page.getByLabel(/基准版本/).locator('option:checked')).toContainText('2405.00123v2');
  await expect(page.locator('.version-summary')).toContainText('建议保留 A · v2');
  await page.getByLabel(/目标版本/).selectOption({ index: 0 });
  await expect(preview).toHaveCount(0);
  await expect(page.getByText('请选择两个不同的版本。')).toBeVisible();
});

test('a pending second PDF is not missing, and a failed read stays recoverable after swapping sides', async ({
  page,
  isMobile,
}) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.route('**/api/research/agent/**', (r) => r.abort());
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('文献与版本').click();
  const source = (title: string, value: number) =>
    fixture(title, [
      [
        'Abstract',
        'Model B latency was ' + value + ' ms.',
        'The number was measured across thirty independent repetitions.',
      ],
    ]);
  const prefix = 'Experiment ' + 'chapter-'.repeat(12);
  await page
    .getByLabel('上传本地 PDF')
    .setInputFiles([
      source(prefix + 'Baseline', 1234),
      source(prefix + 'Revised', 3456),
      source('Reference', 5678),
    ]);
  await expect(page.locator('.batch-receipt')).toContainText('入库 3');
  await page.reload();
  await button('文献与版本').click();
  await expect(page.locator('.ingest-item').filter({ hasText: 'Reference' })).toBeVisible();
  // Only defer delivery of IDB values to the app. The backing store is intact for retry.
  await page.evaluate(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const req = get.call(this, key);
      if (this.name !== 'paper_pages' || !String(key).includes('upload-experiment')) return req;
      const pending = {} as { result?: unknown; onsuccess?: () => void };
      req.onsuccess = () => {
        const event = 'read:' + key;
        document.addEventListener(
          event,
          (e) => {
            pending.result = (e as CustomEvent).detail ? req.result : undefined;
            pending.onsuccess?.();
          },
          { once: true },
        );
        document.body.setAttribute('data-ready-' + key, 'true');
      };
      return pending as IDBRequest;
    };
  });
  await button('跨版本对比').click();
  const a = page.getByLabel(/基准版本/),
    b = page.getByLabel(/目标版本/);
  const options = await a.locator('option').allTextContents();
  await a.selectOption({ index: options.findIndex((s) => s.includes('Baseline')) });
  await b.selectOption({ index: options.findIndex((s) => s.includes('Revised')) });
  const base = await a.inputValue(),
    updated = await b.inputValue();
  const settle = async (key: string, ok: boolean) => {
    await expect(page.locator('body')).toHaveAttribute('data-ready-' + key, 'true');
    await page.evaluate(
      ({ key, ok }) => {
        document.body.removeAttribute('data-ready-' + key);
        document.dispatchEvent(new CustomEvent('read:' + key, { detail: ok }));
      },
      { key, ok },
    );
  };
  const status = page.locator('.comparison-message');
  await settle(base, true);
  await expect(status).toContainText('A 已读取');
  await expect(status).toContainText('B 读取中');
  await expect(button('重新读取')).toHaveCount(0);
  await button('交换对比版本').click();
  await expect(status).toContainText('A 读取中');
  await expect(status).toContainText('B 已读取');
  await settle(updated, false);
  await expect(status).toContainText('未读到文献 A 的全文');
  const retry = button('重新读取');
  await expect(retry).toBeInViewport({ ratio: 1 });
  await retry.press('Enter');
  await expect(button('正在重读…')).toBeFocused();
  await expect(button('正在重读…')).toBeDisabled();
  await expect(status).not.toContainText('未读到');
  await settle(updated, true);
  await expect(page.locator('.version-summary')).toBeVisible();
  await expect(page.locator('.ingest-compare')).toBeFocused();
  await expect(a).toHaveValue(updated);
  await expect(b).toHaveValue(base);
});

test('paragraph search recovers without losing the selected kind or discarding a matching query', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.route('**/api/research/agent/**', (r) => r.abort());
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('文献与版本').click();
  await button('跨版本对比').click();
  const filter = button('修订 3');
  await filter.press('Enter');
  const search = page.getByRole('searchbox', { name: '搜索对比段落' });
  const rows = page.locator('.version-hunk');
  await search.fill('Model Variations');
  await expect(rows).toHaveCount(0);
  const widen = button('查看其他类型的 1 段匹配');
  await expect(widen).toBeInViewport({ ratio: 1 });
  await expect(search).toBeInViewport({ ratio: 1 });
  await widen.press('Enter');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('Model Variations');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Model Variations');
  await expect(button('全部 10')).toHaveAttribute('aria-pressed', 'true');
  await filter.click();
  await search.fill('no matching section 654321');
  await expect(widen).toHaveCount(0);
  await button('清除关键词，查看修订段落').click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveCount(3);
  await search.fill('significantly');
  await expect(page.locator('.version-hit')).toHaveCount(2);
  await expect(page.locator('.version-find [role=status]')).toContainText('1 段');
  await button('清除段落搜索').click();
  await expect(search).toBeFocused();
  await search.fill('Model Variations');
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(rows).toHaveCount(3);
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
});
