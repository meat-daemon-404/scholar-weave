import { expect, test } from '@playwright/test';
import { fixture } from './pdf-fixture';

test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.route('**/api/research/agent/**', (r) => r.abort());
  await page.goto('/');
});

test('mixed PDF results do not bury the draft, and each failure is readable', async ({ page }) => {
  const draft = page.getByLabel('输入科研目标或问题');
  await draft.fill('对照实验条件');
  const good = fixture('Original paper', [['The report contains one independent measurement.']]);
  const broken = Array.from({ length: 4 }, (_, i) => ({
    name: '长文件名_' + 'experiment'.repeat(11) + i + '.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('invalid file'),
  }));
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入我的论文' }).click();
  await (await chooser).setFiles([good, ...broken]);
  const details = page.getByRole('button', { name: '查看导入明细' });
  await expect(details).toBeFocused();
  await expect(details).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('status').filter({ hasText: '入库 1 · 失败 4' })).toBeVisible();
  await expect(draft).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: '导入明细' });
  await expect(dialog.getByRole('listitem')).toHaveCount(5);
  await expect(dialog.getByRole('listitem').first()).toContainText('已入库');
  for (const { name } of broken)
    await expect(dialog.getByRole('listitem').filter({ hasText: name })).toContainText('失败');
  const results = dialog.getByRole('list');
  expect(await results.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await results.press('End');
  await expect(dialog.getByRole('listitem').last()).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press('Escape');
  await expect(details).toBeFocused();
  await page.getByRole('button', { name: '关闭导入提示' }).click();
  await expect(
    page
      .getByRole('button', { name: /导入文献|上传 PDF 或 CSV/ })
      .filter({ visible: true })
      .first(),
  ).toBeFocused();
  await expect(draft).toHaveValue('对照实验条件');
});

test('a batch reports which CSV survived, even inside the library drawer', async ({
  page,
  isMobile,
}) => {
  if (isMobile) await page.getByRole('button', { name: /^打开文献源/ }).click();
  const shelf = page.getByLabel(isMobile ? '文献源列表' : '文献源侧栏', { exact: true });
  const csv = (name: string) => ({
    name,
    mimeType: 'text/csv',
    buffer: Buffer.from('name,score\nA,1'),
  });
  await shelf
    .locator('input[type=file]')
    .setInputFiles([
      csv('first.csv'),
      csv('latest.csv'),
      { ...csv('skip.txt'), mimeType: 'text/plain' },
    ]);
  const trigger = shelf.getByRole('button', { name: '查看导入明细' });
  await trigger.click();
  const rows = page.getByRole('dialog', { name: '导入明细' }).getByRole('listitem');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('已替换');
  await expect(rows.nth(1)).toContainText('已附加');
  await expect(rows.nth(2)).toContainText('跳过');
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  if (isMobile) await shelf.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.getByLabel('移除 CSV 附件')).toContainText('latest.csv');
});
