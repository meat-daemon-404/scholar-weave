import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';

test.use({ serviceWorkers: 'block' });

test('the distributed J12 PDF distinguishes resolution changes without calling a model', async ({
  page,
}) => {
  const outbound: string[] = [];
  await page.route('**/api/research/health', (route) =>
    route.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
  );
  await page.route('**/api/research/{agent,arxiv,models}/**', (route) => {
    outbound.push(route.request().url());
    return route.abort();
  });
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(resolve('examples/J12.pdf'));
  await expect(page.getByText(/已入库「/).first()).toBeAttached();
  await page
    .getByRole('button', { name: /论文矛盾检测/ })
    .first()
    .click();
  const panel = page.locator('.consistency').last();
  await expect(panel.getByRole('heading', { name: '实验条件不同' })).toBeVisible();
  await expect(panel).toContainText('不直接计算差值');
  await panel.locator('.comparison-detail summary').click();
  const sheet = panel.locator('.comparison-sheet');
  await expect(sheet.getByText('224 × 224', { exact: true })).toBeVisible();
  await expect(sheet.getByText('384 × 384', { exact: true })).toBeVisible();
  await expect(sheet).toContainText('81.2%');
  await expect(sheet).toContainText('84.5%');
  expect(outbound).toEqual([]);
});
