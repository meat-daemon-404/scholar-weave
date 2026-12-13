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
