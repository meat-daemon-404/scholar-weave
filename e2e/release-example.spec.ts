import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';

test.use({ serviceWorkers: 'block' });

test('the distributed J12 PDF distinguishes resolution changes without calling a model', async ({
  page,
  isMobile,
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
  if (isMobile) await expect(panel.locator('.cons-entry > button').first().locator('svg')).toBeVisible();
  await expect(panel).toContainText('不直接计算差值');
  await panel.locator('.comparison-detail summary').click();
  const sheet = panel.locator('.comparison-sheet');
  await expect(sheet.getByText('224 × 224', { exact: true })).toBeVisible();
  await expect(sheet.getByText('384 × 384', { exact: true })).toBeVisible();
  await expect(sheet).toContainText('81.2%');
  await expect(sheet).toContainText('84.5%');
  expect(outbound).toEqual([]);
});

test('dark keyboard review exposes both readings and returns to the disclosure without losing the report', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1280, height: 720 });
  await page.addInitScript(() => localStorage.setItem('sw_theme_mode', 'dark'));
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.goto('/');
  if (isMobile) await expect(page.locator('.workspace-nav button').last()).toBeInViewport({ ratio: 1 });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const file = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入我的论文' }).press('Enter');
  await (await file).setFiles(resolve('examples/J12.pdf'));
  await page.locator('.scan-launch[data-demo=false]').press('Enter');
  const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
  const detail = panel.locator('summary').filter({ hasText: '核对分辨率' });
  await detail.press('Enter');
  const table = panel.getByRole('region', { name: '实验条件逐项对照' });
  const row = table.getByRole('row', { name: /分辨率.*224 × 224.*384 × 384/ });
  await expect(row).toBeInViewport({ ratio: 0.99 });
  const readings = table.locator('thead b');
  await expect(readings).toHaveText(['81.2%', '84.5%']);
  const [first, second] = await readings.evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().top),
  );
  expect(first).toBe(second);
  await page.keyboard.press('Tab');
  await expect(table).toBeFocused();
  await table.press('End');
  await table.press('Escape');
  await expect(table).toBeHidden();
  await expect(detail).toBeFocused();
  await expect(detail).toBeInViewport({ ratio: 1 });
  await expect(detail).toHaveCSS('outline-width', '2px');
  expect(await detail.evaluate((e) => getComputedStyle(e).outlineColor)).toEqual(
    await detail.evaluate((e) => getComputedStyle(e).color),
  );
  await detail.press('Space');
  await expect(row).toBeInViewport({ ratio: 0.99 });
  await expect(panel).toContainText('不直接计算差值');
});

test('landscape J12 shows both resolutions alongside their original readings', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 568, height: 320 } : { width: 640, height: 360 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.route('**/api/research/agent/**', (r) => r.abort());
  await page.goto('/');
  const chosen = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入我的论文' }).click();
  await (await chosen).setFiles(resolve('examples/J12.pdf'));
  await page.locator('.scan-launch[data-demo=false]').click();
  const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
  await expect(panel.getByRole('heading', { name: '实验条件不同' })).toBeInViewport({ ratio: 1 });
  await expect(panel.locator('.cons-verdict')).toContainText('不直接计算差值');
  const conditions = panel.locator('.cons-grid .cons-split');
  await expect(conditions).toHaveCount(2);
  const values = panel.locator('.cons-grid strong');
  await expect(values).toHaveText(['81.2%', '84.5%']);
  for (const item of [
    panel.locator('.cons-verdict'),
    ...(await conditions.all()),
    ...(await values.all()),
    page.locator('.composer-note'),
  ])
    await expect(item).toBeInViewport({ ratio: 1 });
});

test('compact citation keeps the PDF line, extracted measurement and return action in view', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 568, height: 320 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.route('**/api/research/agent/**', (r) => r.abort());
  await page.goto('/');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入我的论文' }).click();
  await (await chooser).setFiles(resolve('examples/J12.pdf'));
  await page.locator('.scan-launch[data-demo=false]').click();
  const report = page.getByRole('region', { name: '论文内部矛盾检测' });
  const source = report.getByRole('button', { name: /定位.*84\.5%/ });
  await source.press('Enter');
  const text = page.locator('.reader-line[aria-current=location]');
  const original = page.getByRole('region', { name: /PDF 原件第 2 页，引文所在行已高亮/ });
  const back = page.getByRole('button', { name: '返回问答', exact: true });
  await expect(text).toBeFocused();
  await expect(text.locator('mark')).toHaveText('84.5');
  await expect(original.locator('.pdf-line-mark')).toBeInViewport({ ratio: 0.99 });
  for (const el of [
    text.locator('.reader-measure'),
    page.locator('.reader-position'),
    page.getByRole('button', { name: '放大原页' }),
    back,
  ]) {
    await expect(el).toBeInViewport({ ratio: 1 });
  }
  await back.click();
  await expect(source).toBeFocused();
  await expect
    .poll(() => source.locator(':scope > span:first-child').evaluate((el) => getComputedStyle(el).color))
    .not.toBe('rgb(255, 255, 255)');
  await expect(report.locator('.cons-verdict')).toContainText('不直接计算差值');
  await expect(report.locator('.cons-verdict')).toBeInViewport({ ratio: 1 });
  if (!isMobile)
    await expect(report.getByRole('heading', { name: '实验条件不同' })).toBeInViewport({
      ratio: 1,
    });
  for (const reading of await report.locator('.cons-entry > button').all()) {
    await expect(reading).toBeInViewport({ ratio: 0.99 });
    await expect.poll(() =>
      reading.evaluate((el) => {
        const { left, width, bottom } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(left + width / 2, bottom - 5));
      }),
    ).toBe(true);
  }
  if (isMobile) await expect(report.locator('.cons-foot')).toBeInViewport({ ratio: 0.99 });
});
