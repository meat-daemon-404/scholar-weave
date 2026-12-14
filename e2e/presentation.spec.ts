import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 1366, height: 768 });
});

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

test('the local example opens its exact excerpt without asking a configured model', async ({
  page,
  isMobile,
}) => {
  const calls: string[] = [];
  await page.route('**/api/research/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/health'))
      return route.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } });
    calls.push(pathname);
    return route.abort();
  });
  await page.goto('/');
  await expect(page.getByText('controlled', { exact: true }).first()).toBeAttached();
  const example = page.getByRole('button', { name: /查看示例原文/ });
  await expect(example).toBeInViewport({ ratio: 0.99 });
  await expect(button(page, '发送')).toBeInViewport({ ratio: 0.99 });
  await example.press('Enter');

  const context = page.getByRole('region', { name: '引用上下文' });
  await expect(context).toContainText('非原件');
  await expect(context).toContainText(/节选\s*4/);
  const line = page.locator('[aria-current="location"]');
  await expect(line).toContainText(
    'Our big Transformer model achieves 28.4 BLEU on WMT 2014 English-to-German',
  );
  await expect(line).toBeFocused();
  await expect(line).toBeInViewport();
  await page
    .getByLabel('科研工作台右侧面板')
    .getByRole('button', { name: '关闭', exact: true })
    .click();
  await expect(button(page, '已选 3 篇文献')).toBeVisible();
  expect(calls).toEqual([]);

  // Do not present the sample as evidence for a different selection.
  if (isMobile) await page.getByRole('button', { name: /^打开文献源/ }).click();
  await page.getByRole('checkbox', { name: /Attention Is All You Need \(v7\)/ }).uncheck();
  if (isMobile)
    await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click();
  await expect(button(page, '已选 2 篇文献')).toBeVisible();
  await expect(example).toHaveCount(0);
});

test('a long offline answer opens on its evidence, including in persisted dark mode', async ({
  page,
}) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.goto('/');
  await button(page, '切换到深色').click();
  await page.reload();
  await expect(button(page, '切换到浅色')).toBeInViewport();
  const input = page.getByLabel('输入科研目标或问题');
  await expect(input).toBeInViewport({ ratio: 0.99 });
  await input.fill('Transformer WMT BLEU');
  await button(page, '发送').click();
  const status = page.getByRole('status').filter({ hasText: '原文摘录' });
  await expect(status).toBeInViewport();
  const first = page.getByRole('button', { name: /^打开证据 E1\b/ });
  await expect(first).toBeInViewport();
  await first.press('Enter');
  await expect(page.locator('[aria-current="location"]')).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(first).toBeFocused();
  await expect(first).toBeInViewport();
});

test('the 22-node network fits at first open, after zoom reset and in full width', async ({
  page,
  isMobile,
}) => {
  await page.goto('/');
  await button(page, '图谱').click();
  await button(page, '查看示例图谱').click();
  await expect(page.getByText('示例引用网络 · 22 篇 · 34 条引用')).toBeVisible();
  const chart = page.getByLabel('可滚动引用图谱');
  const nodes = chart.getByRole('button');
  const overflow = () => chart.evaluate((el) => el.scrollWidth - el.clientWidth);
  async function expectFit() {
    await expect(nodes).toHaveCount(22);
    await expect(chart).toBeInViewport({ ratio: 0.99 });
    await expect.poll(overflow).toBeLessThanOrEqual(1);
    for (const node of await nodes.all()) await expect(node).toBeInViewport({ ratio: 0.98 });
  }
  await expectFit();
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toBeHidden();
  await chart.press('Tab');
  await expect(tooltip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tooltip).toBeHidden();
  await button(page, '放大图谱').click();
  await expect.poll(overflow).toBeGreaterThan(1);
  await button(page, '适应画布').click();
  await expectFit();
  if (!isMobile) {
    await button(page, '全宽展开').click();
    await expectFit();
  }
});

async function download(page: Page, action: string, filename: string) {
  const waiting = page.waitForEvent('download');
  await button(page, action).click();
  const file = await waiting;
  expect(file.suggestedFilename()).toBe(filename);
  return readFile(await file.path());
}

test('the plot is visible before editing and both exports reflect the current figure', async ({
  page,
}) => {
  await page.goto('/');
  await button(page, '写作与制图').click();
  const svg = page.getByRole('img', { name: '图表预览' }).locator('svg');
  await expect(svg).toBeInViewport({ ratio: 0.99 });
  await expect(button(page, '导出 3× PNG')).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByLabel('实验 CSV 数据')).toBeHidden();
  await button(page, '编辑数据').click();
  await page.getByLabel('实验 CSV 数据').fill('Method,Latency_ms\nOrchid,11\nFern,35\n');
  await expect(svg).toContainText('Orchid');
  const vector = await download(page, '下载 SVG', 'scholarweave-chart.svg');
  expect(vector.toString()).toContain('Orchid');
  const png = await download(page, '导出 3× PNG', 'scholarweave-figure-chart-3x.png');
  expect(png.toString('ascii', 1, 4)).toBe('PNG');
  const dimensions = await svg.evaluate((el: SVGSVGElement) => {
    const { width, height } = el.viewBox.baseVal;
    return [width * 3, height * 3];
  });
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual(dimensions);
});
