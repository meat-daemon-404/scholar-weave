import { expect, test } from '@playwright/test';
import { fixture } from './pdf-fixture';

test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page, isMobile }, info) => {
  const landscape = info.tags.includes('@landscape');
  await page.setViewportSize(
    landscape
      ? isMobile
        ? { width: 568, height: 320 }
        : { width: 640, height: 360 }
      : isMobile
        ? { width: 320, height: 568 }
        : { width: 1280, height: 720 },
  );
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

test('group arrows stay put across different metrics and hand focus to the picker at both ends', async ({
  page,
  isMobile,
}) => {
  const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
  const group = panel.getByLabel('跳至指定对照组');
  const previous = panel.getByRole('button', { name: '上一组指标' });
  const next = panel.getByRole('button', { name: '下一组指标' });
  const values = panel.locator('.cons-grid strong');
  await next.click({ trial: true });
  const origin = await next.boundingBox();
  if (!origin) throw new Error('Missing group control');
  if (isMobile) {
    expect(origin.width).toBeGreaterThanOrEqual(36);
    expect(origin.height).toBeGreaterThanOrEqual(36);
  }
  for (const i of [1, 2, 3, 4]) {
    if (isMobile)
      await page.touchscreen.tap(origin.x + origin.width / 2, origin.y + origin.height / 2);
    else await next.press('Enter');
    await expect(group).toHaveValue(String(i));
    if (isMobile) expect(await next.boundingBox()).toEqual(origin);
    for (const value of await values.all()) await expect(value).toBeInViewport({ ratio: 1 });
    if (i === 3) {
      await expect(values).toHaveText(['18ms', '29ms']);
      for (const value of await values.all()) {
        expect(
          await value.evaluate((el) => {
            const num = document.createRange();
            num.selectNodeContents(el.firstChild!);
            const unit = el.querySelector('small')!.getBoundingClientRect();
            const line = num.getBoundingClientRect();
            return unit.left >= line.right - 1 && unit.top < line.bottom && unit.bottom > line.top;
          }),
        ).toBe(true);
      }
    }
  }
  await expect(next).toBeDisabled();
  await expect(group).toBeFocused();
  await expect(values).toHaveText(['81%', '81%']);
  await page.keyboard.press('Shift+Tab');
  await expect(previous).toBeFocused();
  for (const i of [3, 2, 1, 0]) {
    await page.keyboard.press('Enter');
    await expect(group).toHaveValue(String(i));
  }
  await expect(previous).toBeDisabled();
  await expect(group).toBeFocused();
  await expect(values).toHaveText(['72%', '73%']);
  await page.keyboard.press('Tab');
  await expect(next).toBeFocused();
});

test('search by original value, keep physical indices across personal filters and reopen a marked group', async ({
  page,
}) => {
  const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
  const open = panel.getByRole('button', { name: '查找对照组' });
  const picker = panel.getByLabel('跳至指定对照组');
  const opinion = panel.getByLabel('个人复核意见');
  const dialog = page.getByRole('dialog', { name: '查找对照组' });
  const search = dialog.getByRole('searchbox');
  const hit = dialog.getByRole('button', { name: /Model C/ });
  const pending = dialog.getByRole('button', { name: '待复核 3' });
  await expect(open).toBeVisible();
  expect(
    await open.evaluate(
      (e) =>
        e.getBoundingClientRect().right <=
        e.parentElement!.querySelector('.cons-scope')!.getBoundingClientRect().left,
    ),
  ).toBe(true);
  await open.press('Enter');
  await expect(search).toBeFocused();
  await expect(dialog.getByRole('button', { name: '全部 5' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Model B/ })).toContainText('仅对照');
  await dialog.getByRole('button', { name: '待复核 4' }).click();
  await expect(dialog.getByRole('button', { name: /Model B/ })).toHaveCount(0);
  await search.fill('89%');
  await expect(dialog.getByRole('status')).toContainText('显示 1 组');
  await expect(hit).toContainText('84%');
  await hit.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(picker).toBeFocused();
  await expect(picker).toHaveValue('1');
  await expect(panel.locator('.cons-grid strong')).toHaveText(['84%', '89%']);
  await opinion.selectOption({ label: '需核对解析' });
  await open.click();
  await dialog.getByRole('button', { name: '已标记 1' }).click();
  await expect(hit).toHaveAttribute('aria-current', 'true');
  await expect(hit).toContainText('需核对解析');
  await pending.click();
  await search.fill('model c');
  await expect(hit).toHaveCount(0);
  await dialog.getByRole('button', { name: '清除筛选，查看全部' }).click();
  await expect(search).toBeFocused();
  await expect(hit).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await expect(picker).toHaveValue('1');
  await expect(opinion).toHaveValue('需核对解析');
});

test(
  'short landscape keeps both readings above the editor on scan and jump',
  { tag: '@landscape' },
  async ({ page }) => {
    const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
    const values = panel.locator('.cons-grid strong');
    const editor = page.getByRole('textbox', { name: '输入科研目标或问题' });
    const checkPair = async (expected: string[]) => {
      await expect(values).toHaveText(expected);
      await expect(panel.getByRole('button', { name: '查找对照组' })).toBeInViewport({ ratio: 1 });
      for (const reading of await values.all()) await expect(reading).toBeInViewport({ ratio: 1 });
      await expect(panel.getByLabel('跳至指定对照组')).toBeInViewport({ ratio: 1 });
      await expect(editor).toBeInViewport({ ratio: 1 });
      await expect(page.locator('.chat-footer .composer-note')).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        page.viewportSize()!.width,
      );
    };
    await checkPair(['72%', '73%']);
    await editor.fill('解释原句');
    await panel.getByRole('button', { name: '查找对照组' }).click();
    const dialog = page.getByRole('dialog', { name: '查找对照组' });
    await dialog.getByRole('searchbox').fill('89%');
    await dialog.getByRole('button', { name: /Model C/ }).press('Enter');
    await expect(panel.getByLabel('跳至指定对照组')).toBeFocused();
    await checkPair(['84%', '89%']);
    const source = panel.getByRole('button', { name: /定位.*89%/ });
    await source.click();
    await expect(page.locator('.reader-line[aria-current=location] mark')).toHaveText('89');
    await page.keyboard.press('Escape');
    await expect(source).toBeFocused();
    await expect(source).toBeInViewport({ ratio: 1 });
    await checkPair(['84%', '89%']);
    await expect(editor).toHaveValue('解释原句');
    await page.getByRole('button', { name: '深度思考', exact: true }).click();
    await expect(editor).toHaveValue('解释原句');
  },
);
