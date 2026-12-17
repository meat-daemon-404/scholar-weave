import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fixture } from './pdf-fixture';

test.use({ serviceWorkers: 'block' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
test.beforeEach(async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 1366, height: 768 });
  await page.route('**/api/research/health', (route) =>
    route.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
  );
});
test('the front page follows the selected evidence and opens its exact passage', async ({
  page,
}) => {
  await page.goto('/');
  const hero = page.locator('.case-study');
  const next = button(page, '下一条证据');
  await expect(hero).toContainText('41.0');
  for (const [title, value, cta] of [
    ['英译德', '28.4 BLEU', '定位英译德原句'],
    ['训练', '3.5 days', '定位训练原句'],
  ] as const) {
    await next.click();
    await expect(hero.getByRole('heading')).toContainText(title);
    await expect(hero.locator('strong')).toHaveText(value);
    await expect(hero).not.toContainText('41.8');
    await button(page, cta).click();
    await expect(page.locator('[aria-current=location] mark')).toContainText(value);
    await page.keyboard.press('Escape');
    await expect(button(page, '查看示例原文')).toBeFocused();
  }
  await next.click();
  await expect(hero.getByRole('heading')).toContainText('该引用哪个数');
  await expect(hero.locator('strong')).toHaveText(['41.8', '41.0']);
  await button(page, '论文矛盾检测 · 核对三处原文').click();
  const panel = page.locator('.consistency').last();
  await expect(panel).toContainText('0.8 BLEU');
  await expect(panel.locator('.cons-relation')).toHaveText(['=', '≠']);
  await expect(panel.locator('.cons-excerpt mark')).toHaveText(['41.8', '41.8', '41.0']);
});

test('cover keeps the version lab separate from the readings and first action', async ({
  page,
  isMobile,
}) => {
  await page.goto('/');
  const open = button(page, '版本与反例');
  for (const width of isMobile ? [320, 390, 680] : [681, 768, 1024, 1366]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 768 });
    await expect(open).toBeInViewport({ ratio: 1 });
    const controls = page.locator('.case-study button');
    await expect(controls).toHaveCount(3);
    for (const control of await controls.all()) {
      await expect(control).toBeInViewport({ ratio: 1 });
      await control.click({ trial: true });
    }
    await expect(page.locator('.case-values strong')).toHaveText(['41.8', '41.0']);
    if (width === 320 || width === 390) await expect(page.locator('.proof-origin')).toBeVisible();
  }
  await open.press('Enter');
  await expect(page.getByRole('dialog', { name: '证据对照室' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
});

test('compare excerpts and inspect the actual counterexample without changing workspace or sending data', async ({
  page,
  isMobile,
}) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
  const calls: string[] = [];
  await page.route('**/api/research/{agent,arxiv,models}/**', (route) => {
    calls.push(route.request().url());
    return route.abort();
  });
  await page.goto('/');
  const draft = page.getByLabel('输入科研目标或问题');
  await draft.fill('保留这条问题');
  const opener = page.locator('.case-explore');
  await opener.click();
  const dialog = page.getByRole('dialog', { name: '证据对照室' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('tbody td b')).toHaveText(['41.8', '41.8', '41.0']);
  await expect(dialog.getByText('未变')).toBeVisible();
  await expect(dialog.getByText(/非全文检测/)).toBeVisible();
  await expect(dialog.getByRole('link')).toHaveCount(6);
  for (const version of [1, 7]) {
    const links = dialog.getByRole('link', { name: new RegExp('打开 v' + version + ' 原件') });
    for (const [index, pageNumber] of [1, 8, 8].entries()) {
      await expect(links.nth(index)).toHaveAttribute(
        'href',
        'https://arxiv.org/pdf/1706.03762v' + version + '#page=' + pageNumber,
      );
    }
  }
  await button(page, '分辨率反例').click();
  await expect(dialog).toContainText('实验条件不同');
  await expect(dialog.locator('.resolution-pair strong')).toHaveText(['224 × 224', '384 × 384']);
  await expect(dialog.locator('.resolution-pair b')).toHaveText(['81.2%', '84.5%']);
  await dialog.getByText('核对两页原句').click();
  await expect(dialog.locator('blockquote').first()).toContainText('81.2');
  await expect(dialog.locator('blockquote').last()).toContainText('84.5');
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  const saved = page.waitForEvent('download');
  await dialog.getByRole('link', { name: '下载 J12.pdf' }).click();
  const file = await saved;
  expect(readFileSync(await file.path()).equals(readFileSync('examples/J12.pdf'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(opener).toBeFocused();
  await expect(draft).toHaveValue('保留这条问题');
  await expect(page.getByText(/已入库「/)).toHaveCount(0);
  expect(calls).toEqual([]);
});

test('short landscape keeps the evidence actions and imported paper in sight', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 568, height: 320 } : { width: 667, height: 375 });
  await page.goto('/');
  const upload = button(page, '导入我的论文');
  for (const item of [
    page.locator('.case-study h1'),
    page.locator('.case-values'),
    button(page, '论文矛盾检测 · 核对三处原文'),
    button(page, '版本与反例'),
    upload,
  ])
    await expect(item).toBeInViewport({ ratio: 1 });
  const chooser = page.waitForEvent('filechooser');
  await upload.click();
  await (
    await chooser
  ).setFiles(
    fixture('Model B Experiments', [
      ['Comparison', 'Abstract', 'Model B accuracy was 84%.'],
      ['Results', 'Model B accuracy was 87%.'],
    ]),
  );
  const scan = page.locator('.scan-launch');
  await expect(scan).toBeFocused();
  await expect(scan).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.paper-cover h1')).toBeInViewport({ ratio: 1 });
  await scan.press('Enter');
  await expect(page.locator('.cons-grid strong')).toHaveText(['84%', '87%']);
});

test('each preview tile shows its page and opens the corresponding PDF original', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 390, height: 844 });
  await page.goto('/');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture(
        'Experiments',
        Array.from({ length: 8 }, (_, i) => [
          'Results',
          'Page ' + (i + 1),
          'The experiment was repeated.',
        ]),
      ),
    );
  const preview = page.getByRole('group', { name: 'PDF 原页速览' });
  for (const n of [1, 4, 8]) {
    const tile = preview.getByRole('button', { name: '打开 PDF 第 ' + n + ' 页' });
    await expect(tile.getByText(n === 1 ? '首页' : '第 ' + n + ' 页')).toBeVisible();
    await expect(tile).toBeInViewport({ ratio: 1 });
    const rect = await tile.boundingBox();
    expect(rect!.width).toBeGreaterThanOrEqual(44);
    expect(rect!.height).toBeGreaterThanOrEqual(44);
  }
  const pageNumber = isMobile ? 4 : 8;
  const open = button(page, '打开 PDF 第 ' + pageNumber + ' 页');
  if (isMobile) await open.tap();
  else await open.press('Enter');
  await expect(
    page.getByRole('region', { name: 'PDF 原件第 ' + pageNumber + ' 页' }),
  ).toBeVisible();
});

test('enlarged text never splits a score or overlays the question on the evidence', async ({
  page,
  isMobile,
}) => {
  const widths = isMobile
    ? ([
        [320, 568],
        [568, 320],
      ] as const)
    : ([
        [681, 375],
        [1366, 768],
      ] as const);
  await page.goto('/');
  const hero = page.locator('.case-study');
  const upload = button(page, '导入我的论文');
  for (const [width, height] of widths) {
    await page.setViewportSize({ width, height });
    for (const scale of [1.25, 1.5, 2]) {
      for (let i = 0; i < 3; i++) {
        if (i) await button(page, '下一条证据').click();
        const issues = await hero.evaluate((el, factor) => {
          // Text-only zoom: unlike viewport zoom, this keeps the columns fixed.
          const targets = Array.from(
            el.querySelectorAll<HTMLElement>(
              'h1,button,.case-context,.case-source,cite,.case-values span,.case-values strong',
            ),
          );
          targets.forEach((t) => t.style.removeProperty('font-size'));
          const sizes = targets.map((t) => parseFloat(getComputedStyle(t).fontSize));
          targets.forEach((t, n) => (t.style.fontSize = sizes[n]! * factor + 'px'));
          const bounds = el.getBoundingClientRect();
          const problems: string[] = [];
          const ranges = (selector: string) => {
            const rects: DOMRect[] = [];
            for (const item of el.querySelectorAll(selector)) {
              const range = document.createRange();
              range.selectNodeContents(item);
              const lines = Array.from(range.getClientRects()).filter((r) => r.width > 1);
              rects.push(...lines);
              if (
                selector === '.case-values strong' &&
                !item.querySelector('small') &&
                lines.length !== 1
              )
                problems.push('split score ' + item.textContent);
              if (
                lines.some(
                  (r) =>
                    r.left < bounds.left - 1 ||
                    r.right > bounds.right + 1 ||
                    r.bottom > bounds.bottom + 1,
                )
              )
                problems.push('clipped ' + item.textContent);
            }
            return rects;
          };
          const scores = ranges('.case-values strong');
          const copy = [
            ...ranges('h1'),
            ...ranges('.case-context'),
            ...ranges('.case-actions button'),
          ];
          for (const a of scores)
            if (
              copy.some(
                (b) =>
                  a.left < b.right - 1 &&
                  a.right > b.left + 1 &&
                  a.top < b.bottom - 1 &&
                  a.bottom > b.top + 1,
              )
            )
              problems.push('score covered');
          for (const item of el.querySelectorAll('.case-actions button')) {
            if (item.scrollWidth > item.clientWidth + 1) problems.push('button overflow');
            const text = Array.from(item.childNodes).find(
              (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
            );
            if (text) {
              const range = document.createRange();
              range.selectNodeContents(text);
              if (range.getClientRects().length > 1) problems.push('wrapped action');
            }
          }
          return problems;
        }, scale);
        expect(issues, width + 'px at ' + scale + 'x, example ' + i).toEqual([]);
        await upload.focus();
        await expect(upload, width + 'px at ' + scale + 'x, example ' + i).toBeInViewport({
          ratio: 1,
        });
      }
      await button(page, '下一条证据').click();
      await expect(hero.locator('strong')).toHaveText(['41.8', '41.0']);
    }
  }
});
