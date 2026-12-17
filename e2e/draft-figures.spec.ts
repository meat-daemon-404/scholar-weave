import { expect, test, type Page } from '@playwright/test';

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}
test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await button(page, '写作与制图').click();
});

test('inserting into a blank draft has a real preview, undo and stable numbering', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const draft = page.getByLabel('学术草稿', { exact: true });
  await button(page, '插入草稿').click();
  const receipt = page.getByRole('group', { name: /^草稿插图：图 1/ });
  await expect(receipt).toBeFocused();
  await expect(receipt).toBeInViewport({ ratio: 0.99 });
  await expect
    .poll(() => receipt.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expect(draft).toHaveValue(/演示数据，不能作为研究结果/);
  await button(page, '专注展示').press('Enter');
  const dialog = page.getByRole('dialog', { name: '专注展示' });
  await expect(dialog.getByRole('img', { name: /演示数据/ })).toBeVisible();
  const close = dialog.getByRole('button', { name: '退出展示' });
  await expect(close).toBeInViewport({ ratio: 1 });
  const zoom = dialog.getByRole('button', { name: '放大展示' });
  expect((await close.boundingBox())?.y).toEqual((await zoom.boundingBox())?.y);
  await page.keyboard.press('Escape');
  await expect(button(page, '专注展示')).toBeFocused();
  await button(page, '撤销插入图 1').click();
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue('');
  await expect(receipt).toHaveCount(0);
  await expect(button(page, '下载草稿')).toBeDisabled();
  await button(page, '实验图表').click();
  await button(page, '插入草稿').click();
  await expect(draft).toHaveValue(/sw-figure-1\.svg/);
});

test('the gallery follows saved Markdown references and exports the original snapshots', async ({
  page,
}) => {
  const draft = page.getByLabel('学术草稿', { exact: true });
  await button(page, '写作自查').click();
  const before = '## 实验\n' + '来自公开样本。\n'.repeat(35) + '\n## 参考文献\n[1] Example';
  await draft.fill(before);
  await button(page, '实验图表').click();
  await page.getByLabel('导入 CSV', { exact: true }).setInputFiles({
    name: '实验.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Method,Latency_ms\nOrchid,11\nFern,35'),
  });
  await expect(page.getByRole('img', { name: '图表预览' })).toContainText('Orchid');
  await button(page, '插入草稿').click();
  await button(page, '撤销插入图 1').click();
  await expect(draft).toHaveValue(before);
  await button(page, '实验图表').click();
  await button(page, '插入草稿').click();
  await button(page, '方法架构图').click();
  await button(page, '插入草稿').click();
  await expect(draft).toHaveValue(
    /sw-figure-1\.svg[\s\S]*实验\.csv[\s\S]*sw-figure-2\.svg[\s\S]*## 参考文献/,
  );
  await expect(page.getByText('已保存到本机', { exact: true })).toBeVisible();
  await page.reload();
  await button(page, '写作与制图').click();
  await button(page, '写作自查').click();
  const choose = page.getByLabel('切换草稿插图');
  await expect(choose).toHaveValue('sw-figure-2.svg');
  await choose.selectOption('sw-figure-1.svg');
  const first = page.getByRole('group', { name: /^草稿插图：图 1/ }).locator('img');
  const url = await first.getAttribute('src');
  expect(decodeURIComponent(url!)).toContain('Orchid');
  const file = page.waitForEvent('download');
  await button(page, '下载草稿').click();
  const md = Buffer.concat(await (await (await file).createReadStream()).toArray()).toString(
    'utf8',
  );
  expect(md).toContain(url);
  expect(md.match(/data:image\/svg\+xml/g)).toHaveLength(2);
  await draft.fill(before);
  await expect(choose).toHaveCount(0);
  await expect(first).toHaveCount(0);
});
