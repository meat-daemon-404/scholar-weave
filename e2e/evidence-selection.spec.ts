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
