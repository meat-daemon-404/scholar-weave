import { expect, test } from '@playwright/test';
import { fixture } from './pdf-fixture';

test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1280, height: 720 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.route('**/api/research/agent/**', (r) => r.abort());
  await page.goto('/');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入我的论文' }).click();
  await (
    await chooser
  ).setFiles(
    fixture('Ablation study', [
      [
        'Analysis',
        'Abstract',
        'Model A accuracy was 72%.',
        'Model B accuracy was 81%.',
        'Model C accuracy was 84%.',
        'Model D accuracy was 91%.',
        'Model E latency was 18 ms.',
      ],
      [
        'Results',
        'Model A accuracy was 73%.',
        'Model B accuracy was 81%.',
        'Model C accuracy was 89%.',
        'Model D accuracy was 93%.',
        'Model E latency was 29 ms.',
      ],
    ]),
  );
  await page.getByRole('button', { name: /论文矛盾检测/ }).click();
});

test('personal review skips matching readings, wraps, reopens and keeps focus on the evidence', async ({
  page,
}) => {
  const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
  const group = panel.getByLabel('跳至指定对照组');
  const decision = panel.getByLabel('个人复核意见');
  const progress = panel.getByRole('group', { name: '个人复核进度' });
  const next = progress.getByRole('button', { name: /继续复核/ });
  await expect(group.locator('option')).toHaveCount(5);
  await expect(group.locator('option').last()).toContainText('仅对照');
  await group.selectOption('2');
  for (const [i, target] of ['3', '0', '1'].entries()) {
    await decision.focus();
    await decision.selectOption({ label: '保留分歧' });
    await expect(progress).toContainText('个人标记 ' + (i + 1) + ' / 4');
    await expect(next).toContainText('第 ' + (Number(target) + 1) + ' 组');
    await expect(next).toBeInViewport({ ratio: 1 });
    await next.press('Enter');
    await expect(group).toBeFocused();
    await expect(group).toHaveValue(target);
    await expect(decision).toHaveValue('');
    for (const value of await panel.locator('.cons-grid strong').all())
      await expect(value).toBeInViewport({ ratio: 1 });
  }
  await decision.selectOption({ label: '需核对解析' });
  await expect(progress).toContainText('个人标记 4 / 4');
  await expect(progress).toContainText('仅代表个人意见');
  await expect(next).toHaveCount(0);
  await expect(group.locator('option').nth(1)).toContainText('需核对解析');
  await decision.selectOption({ label: '待复核' });
  await expect(progress).toContainText('个人标记 3 / 4');
  await expect(progress).toContainText('仅本组待复核');
  await group.selectOption('4');
  await expect(decision).toHaveCount(0);
  await next.click();
  await expect(group).toHaveValue('1');
  await expect(panel.locator('.cons-grid strong')).toHaveText(['84%', '89%']);
});

test('a later successful mark never relabels an unsaved opinion as persisted', async ({ page }) => {
  const group = page.getByLabel('跳至指定对照组');
  const decision = page.getByLabel('个人复核意见');
  const progress = page.getByRole('group', { name: '个人复核进度' });
  await page.evaluate(() => {
    const put = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('scholarweave:review:')) {
        Storage.prototype.setItem = put;
        throw new DOMException('Quota', 'QuotaExceededError');
      }
      return put.call(this, key, value);
    };
  });
  await decision.selectOption({ label: '保留分歧' });
  await expect(progress).toContainText('仅本轮保留');
  await progress.getByRole('button').click();
  await decision.selectOption({ label: '实验条件不同' });
  await expect(progress).toContainText('本组已存本机');
  await group.selectOption('0');
  await expect(progress).toContainText('仅本轮保留');
  await expect(decision).toHaveValue('保留分歧');
  await page.reload();
  await page.getByRole('button', { name: /论文矛盾检测/ }).click();
  await expect(decision).toHaveValue('');
  await expect(progress).toContainText('个人标记 1 / 4');
  await group.selectOption('1');
  await expect(decision).toHaveValue('实验条件不同');
});
