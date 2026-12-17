import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { fixture } from './pdf-fixture';

test.use({ serviceWorkers: 'block' });

for (const width of [1366, 390]) {
  test(
    'manual comparison uses exact lines, stays distinct from a verdict and returns to the source control at ' +
      width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 768 });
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
          fixture('Exact source lines', [
            ['Overview', 'Our error is 3.25%', 'A separate trial gave 13.25%.'],
            ['Test results', 'Encoder  3.75%', 'Other  32.75%'],
          ]),
        );
      await expect(page.getByText(/已入库「/).first()).toBeAttached();
      const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
      await page.getByRole('button', { name: /论文矛盾检测/ }).click();
      const panel = page.locator('.consistency');
      await click('手动对照原文');
      const field = page.getByLabel('查找原文数值');
      await expect(field).toBeFocused();
      await field.fill('3.2');
      await expect(panel).toContainText('没有找到这个数值');
      const hits = panel.locator('.manual-hits button');
      await field.fill('3.25');
      await expect(hits).toHaveCount(1);
      await hits.first().click();
      await expect(hits.first()).toBeDisabled();
      await field.fill('3.75%');
      await hits.first().click();
      await expect(panel).toHaveAttribute('data-diff', 'false');
      await expect(panel).toContainText('手动选取不计入自动检测');
      await click('移除第 2 处');
      await expect(field).toBeFocused();
      await hits.first().click();
      const origin = panel.locator('.manual-source').last();
      await expect(origin).toBeFocused();
      await origin.press('Enter');
      await expect(page.locator('[aria-current=location]').first()).toContainText('3.75%');
      if (width === 1366) {
        await expect(origin).toBeVisible();
        await expect(origin).toHaveAttribute('data-citation-active', 'true');
        const { ink, background } = await origin.evaluate((button) => ({
          ink: getComputedStyle(button).color,
          background: getComputedStyle(button).backgroundColor,
        }));
        expect(ink).not.toBe(background);
        await expect(origin.locator('b')).toHaveCSS('color', ink);
        await expect(origin.locator('svg')).toHaveCSS('color', ink);
      }
      await click('返回问答');
      await expect(origin).toBeFocused();
      await click('引用手选原文到草稿');
      const draft = page.getByLabel('学术草稿', { exact: true });
      await expect(draft).toHaveValue(
        /手动对照 · 未经自动核验[\s\S]*第 1 页 · 3\.25%[\s\S]*第 2 页 · 3\.75%/,
      );
      expect(await draft.inputValue()).not.toContain('13.25%');
      expect(posts).toEqual([]);
    },
  );
}

test('resume an unmatched record without replacing the first selection', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.goto('/');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture('Different subjects', [
        ['Abstract', 'Model A accuracy was 75%.'],
        ['3. Results', 'Model B accuracy was 81%.'],
      ]),
    );
  await page.getByRole('button', { name: /论文矛盾检测/ }).click();
  const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
  const first = panel.getByRole('button', { name: '选入对照' }).first();
  const other = panel.locator('.manual-options button');
  const toggle = panel.locator('.manual-toggle');
  const marks = panel.locator('.manual-source mark');
  await first.click();
  await expect(marks).toHaveText(['75%']);
  await expect(other).toHaveCount(1);
  await expect(other).toBeFocused();
  await expect(other).toContainText('Model B accuracy was 81%');
  if (isMobile) {
    await other.tap();
  } else {
    await toggle.click();
    await expect(toggle).toContainText('1/2');
    await expect(panel.getByRole('button', { name: '已选', exact: true })).toBeDisabled();
    await panel.getByRole('button', { name: '选为第二处' }).press('Enter');
  }
  await expect(marks).toHaveText(['75%', '81%']);
  await expect(panel.locator('.manual-source').last()).toBeFocused();
  await expect(panel.locator('.manual-use')).toBeInViewport({ ratio: 1 });
  await expect(panel).toHaveAttribute('data-diff', 'false');
  await expect(panel).toContainText('手动选取不计入自动检测');
  await toggle.click();
  await expect(toggle).toContainText('2/2');
  await expect(panel.locator('.manual-start')).toHaveCount(0);
  await toggle.click();
  await expect(marks).toHaveText(['75%', '81%']);
  await panel.getByRole('button', { name: '移除第 2 处' }).click();
  await expect(marks).toHaveText(['75%']);
  await expect(page.getByLabel('查找原文数值')).toBeFocused();
});

test('draft evidence and its title remain readable beside the original on short screens', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const name =
    'Comparative_Evaluation_of_Experiments_with_Multiple_Benchmarks_and_Statistical_Evidence_2026';
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.goto('/');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture(name, [
        ['Abstract', 'Model A accuracy was 75.12345%.'],
        ['3. Results', (isMobile ? 'Model B' : 'Model A') + ' accuracy was 81.98765%.'],
      ]),
    );
  await page.getByRole('button', { name: /论文矛盾检测/ }).click();
  if (isMobile) {
    await page.locator('.manual-start').first().click();
    await page.locator('.manual-options button').tap();
    await page.locator('.manual-use').click();
  } else await page.locator('.cons-write').click();
  const source = page.locator('.draft-pair');
  const editor = page.getByLabel('学术草稿', { exact: true });
  await expect(source.getByText(isMobile ? '手选对照' : '检测摘录', { exact: true })).toBeVisible();
  await expect(editor).toBeInViewport({ ratio: 0.65 });
  const text = await editor.inputValue();
  if (isMobile) expect(text).toContain('未经自动核验');
  const values = source.locator('button b');
  await expect(values).toHaveText(['75.12345%', '81.98765%']);
  for (const reading of await values.all()) {
    await expect(reading).toBeInViewport({ ratio: 1 });
    expect(
      await reading.evaluate((e) => e.scrollWidth <= e.clientWidth && e.clientHeight <= 24),
    ).toBe(true);
  }
  const toggle = source.locator('summary');
  await toggle.press('Enter');
  await expect(source.locator('p')).toContainText(name);
  expect(await source.locator('p').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await toggle.press('Enter');
  const link = source.getByRole('button', { name: /第 2 页/ });
  await link.click();
  await expect(page.locator('[aria-current=location]').first()).toContainText('81.98765');
  await page.getByRole('button', { name: '返回草稿' }).click();
  await expect(link).toBeFocused();
  await expect(editor).toHaveValue(text);
  await expect(page.getByLabel('研究想法')).toBeVisible();
});

test('multiple intact citations stay navigable without changing the draft or download', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 });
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
      fixture('Multiple evidence', [
        [
          'Abstract',
          'Model B accuracy was 84.12345%.',
          'Model B latency was 1234.567 ms.',
          'Model B recall was 89%.',
        ],
        [
          'Results',
          'Model B accuracy was 87.98765%.',
          'Model B latency was 2345.123 ms.',
          'Model B recall was 82%.',
        ],
      ]),
    );
  const scan = page.locator('.scan-launch[data-demo=false]');
  await expect(scan).toBeVisible();
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click();
  await click('写作与制图');
  await click('写作自查');
  const draft = page.getByLabel('学术草稿', { exact: true });
  const original = '## 引言\n' + 'Some original words. '.repeat(50);
  await draft.fill(original);
  await click('问答');
  await scan.click();
  const panel = page.locator('.consistency');
  const pick = panel.getByLabel('跳至指定对照组');
  const pair = page.locator('.draft-pair');
  const selector = page.getByLabel('切换草稿引文');
  const position = () => draft.evaluate((el) => el.scrollTop);
  const readings = [
    ['84.12345%', '87.98765%'],
    ['1234.567ms', '2345.123ms'],
    ['89%', '82%'],
  ];
  let top = 0;
  for (const [index, values] of readings.entries()) {
    if (index) {
      await click('问答');
      await pick.selectOption({ index });
    }
    await panel.locator('.cons-write').click();
    await expect(pair).toHaveCount(1);
    await expect(pair.locator('button b')).toHaveText(values);
    await expect.poll(position).toBeGreaterThan(top);
    top = await position();
  }
  await expect(selector.locator('option')).toHaveCount(3);
  await expect(selector).toBeInViewport({ ratio: 1 });
  await expect(draft).toBeInViewport({ ratio: 0.65 });
  const text = await draft.inputValue();
  expect(text.startsWith(original.trim())).toBe(true);
  await selector.selectOption({ index: 0 });
  await expect(pair.locator('button b')).toHaveText(readings[0]);
  await expect.poll(position).toBeLessThan(top);
  await click('定位引文');
  await expect(draft).toBeFocused();
  const caret = await draft.evaluate((el: HTMLTextAreaElement) => el.selectionStart);
  expect(text.slice(caret)).toMatch(/^> Model B · 准确率/);
  const link = pair.getByRole('button', { name: /第 2 页/ });
  await link.click();
  await expect(page.locator('[aria-current=location]').first()).toContainText('87.98765');
  await click('返回草稿');
  await expect(link).toBeFocused();
  await expect(draft).toHaveValue(text);
  const exported = page.waitForEvent('download');
  await click('下载草稿');
  expect(await readFile(await (await exported).path(), 'utf8')).toBe(text);
  expect(posts).toEqual([]);
});
