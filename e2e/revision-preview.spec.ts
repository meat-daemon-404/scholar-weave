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
