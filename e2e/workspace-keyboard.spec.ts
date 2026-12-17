import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page }) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.goto('/');
  await expect(page.getByRole('button', { name: '导入我的论文' })).toBeVisible();
});

test('skip link bypasses the shelf and always targets the active pane', async ({ page }) => {
  const skip = page.getByRole('link', { name: '跳到正文内容' });
  await page.keyboard.press('Tab');
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: '科研对话区' })).toBeFocused();
  await page.keyboard.press('Tab');
  const scan = page.getByRole('button', { name: /论文矛盾检测/ });
  await expect(scan).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: '论文内部矛盾检测' })).toBeFocused();
  await page.getByRole('button', { name: '图谱', exact: true }).press('Enter');
  await skip.press('Enter');
  await expect(page.locator('.studio-bar h2')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '图谱', exact: true })).toBeFocused();
});

test('Ctrl+K and Escape restore the exact opener and never discard draft text', async ({
  page,
}) => {
  const editor = page.getByLabel('输入科研目标或问题');
  const heading = page.getByRole('heading', { name: '审计与配置', exact: true }).first();
  await editor.fill('保留这条未发送的问题');
  await editor.press('Control+k');
  await expect(heading).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue('保留这条未发送的问题');
  const attach = page.getByRole('button', { name: '导入我的论文' });
  await attach.press('Control+k');
  await expect(heading).toBeFocused();
  await page.keyboard.press('Control+k');
  await expect(attach).toBeFocused();
  const audit = page.getByRole('button', { name: '审计与配置', exact: true });
  await audit.press('Enter');
  await page.getByRole('button', { name: '关闭', exact: true }).first().press('Enter');
  await expect(audit).toBeFocused();
});
