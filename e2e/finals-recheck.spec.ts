import { test, expect } from '@playwright/test';
import { fixture } from './pdf-fixture';
test.use({ serviceWorkers: 'block' });
test('manual source cards survive refresh, return from the reader and stay distinct from automated results', async ({
  page,
}) => {
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST') posts.push(r.url());
  });
  await page.route('**/api/research/health', (route) =>
    route.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.goto('/');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture('Review', [
        ['Overview', 'Our error is 3.25%'],
        ['Test results', 'Encoder  3.75%'],
      ]),
    );
  await expect(page.getByText(/已入库「/).first()).toBeAttached();
  const action = (name: string | RegExp) =>
    page.getByRole('button', { name, exact: typeof name === 'string' }).first();
  await action(/论文矛盾检测/).click();
  await action('手动对照原文').click();
  for (const value of ['3.25', '3.75']) {
    await page.getByLabel('查找原文数值').fill(value);
    await page.locator('.manual-hits button').first().click();
  }
  await action('引用手选原文到草稿').click();
  const draft = page.getByLabel('学术草稿', { exact: true });
  const buttons = page.locator('.draft-pair button');
  await expect(draft).toHaveValue(/未经自动核验/);
  await expect(buttons).toHaveCount(2);
  await page.reload();
  await action(/^写作/).click();
  await action('写作自查').click();
  await expect(buttons).toHaveCount(2);
  await buttons.last().click();
  await expect(page.locator('[aria-current=location]').first()).toContainText('3.75%');
  await action('返回草稿').click();
  await expect(buttons.last()).toBeFocused();
  await action('问答').click();
  await action(/论文矛盾检测/).click();
  await action(/继续手动对照/).click();
  await expect(page.locator('.manual-source')).toHaveCount(2);
  await expect(page.locator('.consistency').last()).toHaveAttribute('data-diff', 'false');
  expect(posts).toEqual([]);
});

test('known evaluation split compares the second subscore without mistaking attribution for agreement', async ({
  page,
}) => {
  await page.route('**/api/research/health', (route) =>
    route.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.goto('/');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture('A compound metric', [
        [
          'Table 6: ReviewQA 1.0 (EM/F1 on dev set).',
          'Model ReviewQA',
          '(EM/F1)',
          'Mini 63.2/75.3',
        ],
        ['Results', 'Mini on ReviewQA achieves 71.4 F1 on the dev set.'],
      ]),
    );
  await expect(page.getByText(/已入库「/).first()).toBeAttached();
  await page
    .getByRole('button', { name: /论文矛盾检测/ })
    .first()
    .click();
  const panel = page.locator('.consistency').last();
  await expect(panel).toHaveAttribute('data-comparison', 'difference');
  await expect(panel.locator('h3')).toHaveText('相差 3.9');
  await expect(panel.locator('.cons-grid')).toContainText('EM/F1 第 2 项');
  await expect(panel.locator('.cons-grid strong')).toHaveText(['75.3F1', '71.4F1']);
});
