import { expect, test } from '@playwright/test';
import { fixture } from './pdf-fixture';

test.use({ serviceWorkers: 'block' });

test('clearing a graph query lets the keyboard locate the next paper without a click', async ({
  page,
}) => {
  const requests: string[] = [];
  await page.route(/\/api\/research\/arxiv\/|https?:\/\/(?:[\w-]+\.)*arxiv\.org\//, (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await page.goto('/');
  await page.getByRole('button', { name: '图谱', exact: true }).click();
  await page.getByRole('button', { name: '查看示例图谱' }).click();
  const search = page.getByLabel('定位图谱节点');
  const clear = page.getByRole('button', { name: '清除', exact: true });
  const layout = page.getByRole('button', { name: '引用关系布局' });
  const chart = page.getByLabel('可滚动引用图谱');

  async function clearAndRetype(key: 'Enter' | 'Space') {
    await page.keyboard.press('Tab');
    await expect(clear).toBeFocused();
    await page.keyboard.press(key);
    await expect(clear).toHaveCount(0);
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await expect(layout).toBeVisible();
    await page.keyboard.type('BERT');
    await expect(search).toHaveValue('BERT');
    await page.keyboard.press('Enter');
    await expect(chart.getByRole('button', { name: /^BERT:/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }

  await search.fill('Transformer');
  await page.keyboard.press('Enter');
  await clearAndRetype('Enter');

  await page.getByRole('button', { name: '专注看图' }).click();
  await expect(chart).toBeFocused();
  await search.fill('no-such-paper');
  await clearAndRetype('Space');
  await search.fill('');
  await page.keyboard.press('Tab');
  await expect(layout).toBeFocused();
  expect(requests).toEqual([]);
});

test('narrow example graph keeps emphasized aliases intact before search', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await page.getByRole('button', { name: '图谱', exact: true }).click();
  await page.getByRole('button', { name: '查看示例图谱' }).click();
  const chart = page.getByLabel('可滚动引用图谱');
  const labels = chart.locator('.sw-net-label');
  await expect(labels).toHaveCount(22);
  const flash = chart.getByRole('button', { name: /^FlashAttention:/ });
  await expect(flash).toHaveAttribute('data-adjacent', 'true');

  // The five-column layout reaches a narrower slot just before switching to four.
  for (const height of [640, 651]) {
    await page.setViewportSize({ width: 320, height });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      );
    });
    await expect
      .poll(() =>
        labels.evaluateAll((items) =>
          items
            .filter((item) => item.scrollWidth > item.clientWidth)
            .map((item) => item.textContent),
        ),
      )
      .toEqual([]);
  }
  await flash.getByText('FlashAttention', { exact: true }).click();
  await expect(flash).toHaveAttribute('aria-pressed', 'true');
});

test.describe('touch graph inspection', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 640 } });
  test('jumping from a node to the full title and back preserves the view and the example boundary', async ({
    page,
  }) => {
    await page.goto('/');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('图谱').click();
    await button('查看示例图谱').tap();
    await expect(page.getByRole('heading', { name: /^示例引用网络/ })).toBeFocused();
    const chart = page.getByLabel('可滚动引用图谱');
    const node = chart.getByRole('button', { name: /^Retrieval-Augmented/ });
    await expect(node).toBeInViewport();
    const title = (await node.getAttribute('aria-label'))!;
    const start = await chart.boundingBox();
    await node.tap();
    const jump = button('查看引用详情：' + title);
    await expect(jump).toBeInViewport();
    await expect(page.getByText(/示例数据 · 引用关系预先设定/)).toBeVisible();
    expect(await chart.boundingBox()).toEqual(start);
    await jump.tap();
    const heading = page.getByRole('heading', { name: title, exact: true });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport({ ratio: 0.99 });
    await heading.press('Escape');
    await expect(node).toBeFocused();
    await expect(node).toBeInViewport();
    await jump.tap();
    await button('返回选中节点').tap();
    await expect(node).toBeFocused();
    await expect(node).toHaveAttribute('aria-pressed', 'true');
    await button('返回工作区图谱').tap();
    await expect(page.getByRole('heading', { name: /^工作区引用网络/ })).toBeFocused();
    await expect(jump).toHaveCount(0);
  });
});

test('similar filenames stay distinct on the graph and an isolated paper opens in the reader', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.goto('/');
  const prefix =
    'Comparative_Evaluation_of_Experiments_with_Multiple_Benchmarks_and_Statistical_Evidence_';
  const names = ['2024_Baseline', '2025_Replication', '2026_Validation'].map((s) => prefix + s);
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      names.map((name, i) =>
        fixture(name, [
          ['Abstract', 'Model ' + (i + 1) + ' accuracy was 87%.'],
          ['Results', 'Model ' + (i + 1) + ' accuracy was 84%.'],
        ]),
      ),
    );
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(page.locator('.scan-launch[data-demo=false]')).toBeVisible();
  await button('文献与版本').click();
  await expect(page.locator('.ingest-item')).toHaveCount(3);
  await button('图谱').click();
  await expect(page.getByText('工作区引用网络 · 3 篇 · 0 条引用')).toBeVisible();
  await expect(page.getByText(/未匹配到库内引用/)).toBeVisible();
  const chart = page.getByLabel('可滚动引用图谱');
  const labels = chart.locator('.sw-net-label');
  await expect(labels).toHaveCount(3);
  expect((await labels.allTextContents()).sort()).toEqual([
    '…Baseline',
    '…Replication',
    '…Validation',
  ]);
  await expect
    .poll(() => labels.evaluateAll((els) => els.every((el) => el.scrollWidth <= el.clientWidth)))
    .toBe(true);
  const search = page.getByLabel('定位图谱节点');
  await search.fill('Replication');
  await expect(button('按年份排列')).toBeVisible();
  await search.press('Enter');
  const node = chart.getByRole('button', { name: names[1], exact: true });
  await expect(node).toHaveAttribute('aria-pressed', 'true');
  await button('查看引用详情：' + names[1]).click();
  await expect(page.getByRole('heading', { name: names[1], exact: true })).toBeFocused();
  const choice = page.getByLabel('选择路径终点文献');
  await expect(choice.locator('option').filter({ hasText: '…Baseline' })).toHaveCount(1);
  await choice.selectOption({ index: 1 });
  await expect(page.locator('.sw-net-route')).toContainText('没有连接这两篇文献的已知路径');
  await expect(page.locator('.sw-net-route').getByRole('button')).toHaveCount(0);
  await button('清除路径').press('Enter');
  await expect(choice).toBeFocused();
  const read = button('精读这篇论文');
  await read.click();
  await expect(page.getByLabel('切换阅读文献').locator('option:checked')).toContainText(names[1]);
  await button('返回引用图谱').click();
  await expect(read).toBeFocused();
  await expect(search).toHaveValue('Replication');
  await expect(node).toHaveAttribute('aria-pressed', 'true');
  await button('查看示例图谱').click();
  await expect(read).toHaveCount(0);
});

test('multiple graph matches cycle in both directions without changing zoom or query', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1024, height: 768 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.goto('/');
  const titles = ['Lake samples', 'Forest samples', 'Delta samples', 'Control'];
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      titles.map((title, i) =>
        fixture(title, [
          ['Abstract', 'Sample ' + (i + 1) + ' analysis.'],
          ['Results', 'Yield was ' + (i + 10) + '%.'],
        ]),
      ),
    );
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const activate = async (name: string) => (isMobile ? button(name).tap() : button(name).click());
  await expect(page.locator('.scan-launch[data-demo=false]')).toBeVisible();
  await activate('文献与版本');
  await expect(page.locator('.ingest-item')).toHaveCount(titles.length);
  await activate('图谱');
  const chart = page.getByLabel('可滚动引用图谱');
  const field = page.getByLabel('定位图谱节点');
  const status = page.locator('.sw-net-search [role="status"]');
  const current = () => chart.getByRole('button', { pressed: true }).getAttribute('aria-label');
  // Let the pane finish opening before comparing graph positions across selections.
  await chart.evaluate(async (canvas) => {
    for (let el: Element | null = canvas; el; el = el.parentElement) {
      await Promise.allSettled(el.getAnimations().map((a) => a.finished));
    }
  });
  await field.fill('Control');
  await activate('定位匹配节点');
  expect(await current()).toBe('Control');
  await activate('放大图谱');
  const initial = await chart.boundingBox();
  await field.fill('samples');
  await expect(status).toHaveText('命中 3');
  await field.press('Shift+Enter');
  await expect(status).toContainText('3 / 3');
  const last = await current();
  await activate('下一个匹配节点');
  await expect(status).toContainText('1 / 3');
  const first = await current();
  await activate('下一个匹配节点');
  const second = await current();
  expect(new Set([first, second, last])).toEqual(new Set(titles.slice(0, 3)));
  await activate('上一个匹配节点');
  expect(await current()).toBe(first);
  await field.press('Enter');
  expect(await current()).toBe(second);
  await expect(field).toHaveValue('samples');
  await expect(page.locator('.sw-net-zoom output')).toHaveText('125%');
  expect(await chart.boundingBox()).toEqual(initial);
  await expect(chart.getByRole('button', { pressed: true })).toBeInViewport();
  await field.fill('absent');
  await expect(status).toHaveText('未命中');
  await expect(button('下一个匹配节点')).toHaveCount(0);
  await activate('清除');
  await expect(field).toBeFocused();
  expect(await current()).toBe(second);
});

test('a route row locates the directed hop, and dismissing a path preserves keyboard access', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 });
  await page.goto('/');
  const action = (name: string) => page.getByRole('button', { name, exact: true });
  await action('图谱').click();
  await action('查看示例图谱').click();
  const target = page.getByLabel('选择路径终点文献');
  const chart = page.getByLabel('可滚动引用图谱');
  const walk = page.getByRole('group', { name: '引用路径导览' });
  const route = page.getByRole('list', { name: '按路径顺序排列的文献' });
  await target.selectOption('mcculloch-1943');
  const third = route.getByRole('button', { name: /上篇引用本篇.*Gradient-Based/ });
  if (isMobile) await third.tap();
  else await third.press('Enter');
  await expect(third).toHaveAttribute('aria-current', 'step');
  await expect(action('查看全链')).toBeFocused();
  await expect(walk).toBeInViewport({ ratio: 0.99 });
  await expect(chart).toBeInViewport({ ratio: 0.99 });
  await expect(walk.getByRole('status')).toContainText('第 3 跳');
  await expect(chart.locator('[data-current-link="true"]')).toHaveCount(1);
  await page.keyboard.press('ArrowRight');
  await expect(route.getByRole('button').last()).toHaveAttribute('aria-current', 'step');
  await expect(third).not.toHaveAttribute('aria-current');
  await page.keyboard.press('Escape');
  await expect(chart).toBeFocused();
  await expect(target).toHaveValue('');
  await chart.getByRole('button', { name: /^A Logical Calculus/ }).press('Enter');
  await target.selectOption('transformer-2017');
  await expect(route.getByRole('button', { name: /本篇引用上篇/ })).toHaveCount(4);
  await route.getByRole('button').last().press('Space');
  await expect(walk.getByRole('status')).toContainText('第 4 跳');
  await action('退出路径导览').press('Enter');
  await expect(chart).toBeFocused();
  await expect(route).toHaveCount(0);
  await target.selectOption('transformer-2017');
  await action('清除路径').press('Enter');
  await expect(target).toBeFocused();
  await expect(target).toHaveValue('');
});

test('short landscape keeps the example, plot and node action in view', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 568, height: 320 } : { width: 844, height: 390 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.goto('/');
  const action = (name: string) => page.getByRole('button', { name, exact: true });
  await action('图谱').click();
  const sample = action('查看示例图谱');
  await expect(sample).toBeInViewport({ ratio: 0.99 });
  await sample.click();
  const chart = page.getByLabel('可滚动引用图谱');
  await expect(chart).toBeInViewport({ ratio: 0.99 });
  await expect(chart.getByRole('button')).toHaveCount(22);
  const node = chart.getByRole('button', { name: /^Retrieval-Augmented/ });
  await node.click();
  const inspect = page.getByRole('button', { name: /^查看引用详情：/ });
  await expect(inspect).toBeInViewport({ ratio: 0.99 });
  await expect(chart).toBeInViewport({ ratio: 0.99 });
  await inspect.click();
  const back = action('返回选中节点');
  await expect(back).toBeInViewport({ ratio: 0.99 });
  // Only the workspace should scroll. Moving the document clips the navigation bar.
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await back.click();
  await expect(action('专注看图')).toBeInViewport({ ratio: 0.99 });
  await expect(node).toBeFocused();
  await expect(node).toBeInViewport();
  await expect(inspect).toBeInViewport({ ratio: 0.99 });
  await expect(chart).toBeInViewport({ ratio: 0.99 });
});
