import { test, expect } from '@playwright/test';
import { fixture } from './pdf-fixture';

test.use({ serviceWorkers: 'block' });
test('a long evidence group requires explicit choice and restores only chosen sources after reload', async ({
  page,
}) => {
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST') posts.push(r.url());
  });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.goto('/');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture(
        'Model review',
        ['90', '82', '77', '68'].map((v, i) => [
          i ? 'Results' : 'Abstract',
          'Model C test accuracy was ' + v + '%.',
        ]),
      ),
    );
  await expect(page.getByText(/已入库「/).first()).toBeAttached();
  await page
    .getByRole('button', { name: /论文矛盾检测/ })
    .first()
    .click();
  const region = page.getByRole('region', { name: '论文内部矛盾检测' });
  const boxes = region.getByRole('checkbox');
  await expect(boxes).toHaveCount(4);
  await expect(region.getByRole('button', { name: '请选择证据' })).toBeDisabled();
  await boxes.first().check();
  await boxes.last().check();
  await region.getByRole('button', { name: '引用所选 2 处' }).click();
  const draft = page.getByLabel('学术草稿', { exact: true });
  await expect(draft).toHaveValue(/第 1 页.*90%[\s\S]*第 4 页.*68%/);
  await expect(draft).not.toHaveValue(/82%|77%/);
  await page.reload();
  await page.getByRole('button', { name: /^写作/ }).first().click();
  await page.getByRole('button', { name: '写作自查', exact: true }).click();
  const anchors = page.locator('.draft-pair button');
  await expect(anchors).toHaveCount(2);
  await anchors.last().click();
  await expect(page.locator('[aria-current=location]').first()).toContainText('68%');
  await page.getByRole('button', { name: '返回草稿' }).first().click();
  await expect(anchors.last()).toBeFocused();
  expect(posts).toEqual([]);
});

for (const online of [false, true]) {
  test(
    'opposed conditions remain visible and travel with the note' +
      (online ? ' with network disclosure' : ''),
    async ({ page, isMobile }) => {
      if (online && !isMobile) await page.setViewportSize({ width: 1280, height: 720 });
      await page.route('**/api/research/health', (r) =>
        r.fulfill({ json: { defaultLlmConfigured: online, defaultModel: 'controlled' } }),
      );
      await page.goto('/');
      if (online)
        await expect(page.getByText('controlled', { exact: true }).first()).toBeAttached();
      await page
        .locator('input[type=file]')
        .first()
        .setInputFiles(
          fixture('Protocol', [
            ['Abstract', 'With post-processing, Model R achieved a test F1 of 0.819.'],
            ['Results', 'Without post-processing, Model R achieved a test F1 of 0.714.'],
          ]),
        );
      await expect(page.getByText('已入库「', { exact: false }).first()).toBeAttached();
      await page
        .getByRole('button', { name: /论文矛盾检测/ })
        .first()
        .click();
      const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
      await expect(panel.locator('h3')).toHaveText('实验条件不同');
      await expect(panel.locator('.cons-excerpt').last()).toContainText('Without post-processing');
      await expect(panel.locator('.cons-split').last()).toBeVisible();
      const action = panel.getByRole('button', { name: '引用到草稿' });
      await expect
        .poll(() =>
          action.evaluate((b) => {
            const { x, y, width, height } = b.getBoundingClientRect();
            return [0.1, 0.5, 0.9].every((r) =>
              b.contains(document.elementFromPoint(x + width / 2, y + height * r)),
            );
          }),
        )
        .toBe(true);
      await action.click();
      await expect(page.getByLabel('学术草稿', { exact: true })).toHaveValue(
        /后处理 已使用[\s\S]*后处理 未使用/,
      );
    },
  );
}

test('filtered excerpts keep original indexes, no subset verdict and a recoverable keyboard focus', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
  );
  await page.route('**/api/research/agent/**', (r) => r.abort());
  await page.goto('/');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          document.body.dataset.copied = text;
        },
      },
    });
  });
  const choose = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入我的论文' }).click();
  const values = [
    '4321.05678',
    '1235.12345',
    '4323.05678',
    '1237.12345',
    '4325.05678',
    '1239.12345',
    '4327.05678',
    '1241.12345',
  ];
  await (
    await choose
  ).setFiles(
    fixture(
      'Observations from independent latency experiments on long documents',
      values.map((value, i) => [
        i ? 'Results' : 'Abstract',
        'Model B latency was ' + value + ' ms.',
        'The number was measured across thirty independent repetitions.',
      ]),
    ),
  );
  await page.getByRole('button', { name: /论文矛盾检测/ }).click();
  const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
  const boxes = panel.getByRole('checkbox');
  const filter = panel.getByRole('button', { name: '只看已选' });
  await expect(filter).toBeDisabled();
  await expect(boxes).toHaveCount(8);
  await boxes.first().check();
  await boxes.last().check();
  const grid = panel.locator('.cons-grid');
  const y = await grid.evaluate((e) => e.scrollTop);
  expect(y).toBeGreaterThan(0);
  await filter.click();
  await expect(boxes).toHaveCount(2);
  await expect(boxes.last()).toHaveAccessibleName(/引用第 8 处/);
  await expect(panel.getByText('未单独比较', { exact: false })).toBeVisible();
  await expect(panel.locator('.cons-result h3')).toHaveText('所选原文摘录');
  await expect(grid.locator('strong')).toHaveText(['4321.05678ms', '1241.12345ms']);
  for (const row of await grid.locator('.cons-entry').all())
    await expect(row).toBeInViewport({ ratio: 0.99 });
  await panel.getByRole('button', { name: '复制对照' }).click();
  const copied = await page.locator('body').getAttribute('data-copied');
  expect(copied).toContain('所选原文摘录 · 未单独比较');
  expect(copied).toMatch(/第 1 页.*4321\.05678[\s\S]*第 8 页.*1241\.12345/);
  expect(copied).not.toContain('1235.12345');
  await panel.getByRole('button', { name: '查看全部' }).click();
  await expect(boxes).toHaveCount(8);
  await expect.poll(() => grid.evaluate((e) => e.scrollTop)).toBe(y);
  await filter.click();
  await boxes.first().press('Space');
  await expect(boxes).toHaveCount(1);
  await expect(boxes.first()).toBeFocused();
  await page.keyboard.press('Space');
  await expect(boxes).toHaveCount(8);
  await expect(boxes.last()).toBeFocused();
  await expect(boxes.last()).toBeInViewport();
  await expect(filter).toBeDisabled();
  await expect(panel.getByRole('button', { name: '请选择证据' })).toBeDisabled();
});

test('已选原文可逐列核对，不引入未选的原文或判定', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 600 });
  await page.goto('/');
  const choose = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入我的论文' }).click();
  await (
    await choose
  ).setFiles(
    fixture(
      'Observations from independent latency experiments on long documents',
      Array.from({ length: 8 }, (_, i) => [
        i ? 'Results' : 'Abstract',
        'Model B latency was ' + (1234 + i) + '.12345 ms.',
        'The number was measured across thirty independent repetitions.',
      ]),
    ),
  );
  await page.getByRole('button', { name: /论文矛盾检测/ }).click();
  const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
  const boxes = panel.getByRole('checkbox');
  await expect(boxes).toHaveCount(8);
  const summary = panel.locator('.comparison-detail summary');
  await boxes.last().check();
  await expect(summary).toHaveCount(0);
  for (const i of [3, 0, 5]) await boxes.nth(i).check();
  await panel.getByRole('button', { name: '只看已选' }).click();
  await expect(summary).toHaveText('对照已选 4 处原文');
  await summary.press('Enter');
  const sheet = panel.getByRole('region', { name: '实验条件逐项对照' });
  const readings = sheet.locator('thead b');
  await expect(readings).toHaveText([
    '1234.12345ms',
    '1237.12345ms',
    '1239.12345ms',
    '1241.12345ms',
  ]);
  await expect(sheet.locator('q')).toHaveCount(4);
  await expect(panel.getByText(/未单独判定/)).toBeVisible();
  const next = panel.getByRole('button', { name: '下一列读数' });
  await next.click();
  await expect.poll(() => sheet.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0);
  await sheet.press('End');
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  await expect(readings.last()).toBeInViewport({ ratio: 0.99 });
  await sheet.press('ArrowLeft');
  await expect(next).toHaveAttribute('aria-disabled', 'false');
  await sheet.press('Home');
  await expect.poll(() => sheet.evaluate((e) => e.scrollLeft)).toBe(0);
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(next).toHaveCount(0);
  await sheet.press('Escape');
  await expect(summary).toBeFocused();
  await expect(panel.locator('.cons-result h3')).toHaveText('所选原文摘录');
});
