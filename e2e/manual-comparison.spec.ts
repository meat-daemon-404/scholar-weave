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
