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

test('a long paper title keeps both projector exits on screen in landscape', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto('/');
  await button('图谱').click();
  await button('查看示例图谱').click();
  await button('专注看图').click();
  await button('追踪路径').click();
  await button('下一跳').click();
  await button('下一跳').click();

  const dialog = page.getByRole('dialog', { name: '专注看图' });
  const title = 'Gradient-Based Learning Applied to Document Recognition';
  await expect(dialog.getByText(title, { exact: true })).toHaveAttribute('title', title);
  // Check before clicking: a Playwright click can scroll a clipped control into view.
  await expect(button('退出专注看图')).toBeInViewport({ ratio: 0.99 });
  await expect(button('退出路径导览')).toBeInViewport({ ratio: 0.99 });
  await expect(dialog.getByLabel('选择专注视图的路径终点')).toBeInViewport({ ratio: 0.99 });
  await button('退出路径导览').click();
  await expect(dialog.getByLabel('选择专注视图的路径终点')).toHaveValue('');
  await button('退出专注看图').click();
  await expect(dialog).toBeHidden();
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
