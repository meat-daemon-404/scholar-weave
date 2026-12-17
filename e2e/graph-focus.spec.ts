import { expect, test } from '@playwright/test';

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
