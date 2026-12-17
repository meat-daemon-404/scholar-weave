import { test, expect } from '@playwright/test';
import { fixture } from './pdf-fixture';

test.use({ serviceWorkers: 'block' });

test('choose a single paper from a batch without changing the question scope or other reports', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 });
  const requests: string[] = [];
  await page.route('**/api/**', (r) => {
    if (r.request().url().endsWith('/api/research/health'))
      return r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } });
    requests.push(r.request().url());
    return r.abort();
  });
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const chooser = page.waitForEvent('filechooser');
  await button('导入我的论文').click();
  await (
    await chooser
  ).setFiles(
    ['Alpha', 'Beta', 'Gamma'].map((title, i) =>
      fixture('Review experiment ' + title, [
        ['Abstract', 'Model A accuracy was ' + (70 + i) + '%.'],
        ['Results', 'Model A accuracy was ' + (84 + i) + '%.'],
      ]),
    ),
  );
  const scope = button('已选 3 篇文献');
  await expect(scope).toBeVisible();
  const switcher = button('切换当前论文');
  await expect(switcher).toBeEnabled();
  await switcher.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('listitem')).toHaveCount(3);
  await expect(dialog).toContainText('问答范围不变');
  await dialog.getByRole('button', { name: /Alpha/ }).click();
  await expect(switcher).toBeFocused();
  await expect(page.locator('.paper-cover h1')).toHaveText('Review experiment Alpha');
  const launch = page.locator('.scan-launch');
  await expect(launch).toContainText('70%');
  await launch.click();
  const panels = page.getByRole('region', { name: '论文内部矛盾检测' });
  await expect(panels).toHaveCount(1);
  await expect(panels.first().locator('.cons-grid strong')).toHaveText(['70%', '84%']);
  const inspect = button('选择论文检测内部矛盾');
  await inspect.press('Enter');
  await expect(dialog.locator('[aria-current=true]')).toContainText('Alpha');
  await page.keyboard.press('Escape');
  await expect(inspect).toBeFocused();
  await expect(panels).toHaveCount(1);
  if (isMobile) await inspect.tap();
  else await inspect.click();
  await dialog.getByRole('button', { name: /Beta/ }).click();
  await expect(panels).toHaveCount(2);
  await expect(panels.last()).toBeFocused();
  await expect(panels.last()).toContainText('Review experiment Beta');
  await expect(panels.last().locator('.cons-grid strong')).toHaveText(['71%', '85%']);
  for (const reading of await panels.last().locator('.cons-grid strong').all())
    await expect(reading).toBeInViewport({ ratio: 1 });
  await expect(panels.first().locator('.cons-grid strong')).toHaveText(['70%', '84%']);
  await expect(scope).toBeVisible();
  await inspect.click();
  await expect(dialog.locator('[aria-current=true]')).toContainText('Beta');
  await expect(dialog.getByRole('listitem')).toHaveCount(3);
  await button('关闭论文选择').click();
  expect(requests).toEqual([]);
});
