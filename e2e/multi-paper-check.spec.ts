import { createHash } from 'node:crypto';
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

test('same title and page count keep distinct identities from report to original and Markdown', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 });
  const requests: string[] = [];
  await page.route('**/api/**', (r) => {
    if (r.request().url().endsWith('/api/research/health'))
      return r.fulfill({ json: { defaultLlmConfigured: false } });
    requests.push(r.request().url());
    return r.abort();
  });
  await page.goto('/');
  const files = [73, 89].map((value) =>
    fixture('Same title', [
      ['Abstract', 'Model A accuracy was 72%.'],
      ['Results', 'Model A accuracy was ' + value + '%.'],
    ]),
  );
  const digests = files.map((f) => createHash('sha256').update(f.buffer).digest('hex'));
  const button = (name: string) => page.getByRole('button', { name, exact: true }).first();
  const chooser = page.waitForEvent('filechooser');
  await button('导入我的论文').click();
  await (await chooser).setFiles(files);
  const draft = page.getByLabel('学术草稿', { exact: true });
  for (const [i, digest] of digests.entries()) {
    const label = '#' + digest.slice(0, 8);
    await button(i === 0 ? '切换当前论文' : '选择论文检测内部矛盾').click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: new RegExp(label) })
      .click();
    if (!i) await page.locator('.scan-launch').click();
    const reports = page.getByRole('region', { name: '论文内部矛盾检测' });
    await expect(reports).toHaveCount(i + 1);
    const report = reports.last();
    await expect(report.locator('.cons-caption')).toContainText(label);
    const link = report.getByRole('button', { name: i ? /定位Results.*89%/ : /定位Results.*73%/ });
    await link.press('Enter');
    await expect(page.getByLabel('切换阅读文献').locator('option:checked')).toContainText(label);
    await expect(page.getByRole('textbox', { name: '跳至页码' })).toHaveValue('2');
    await page.keyboard.press('Escape');
    await expect(link).toBeFocused();
    await report.getByRole('button', { name: '引用到草稿' }).click();
    await expect(draft).toHaveValue(new RegExp(digest));
    await expect(page.locator('.draft-source summary')).toContainText(label);
    if (!i) await button('问答').click();
  }
  const original = await draft.inputValue();
  const index = button('查看参考文献');
  await index.press('Enter');
  const dialog = page.getByRole('dialog', { name: '草稿参考文献' });
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await dialog.locator('summary').last().click();
  await expect(dialog.locator('code').last()).toHaveText(digests[1]!);
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(index).toBeFocused();
  await index.click();
  await button('定位参考文献 [2]').click();
  await expect(draft).toBeFocused();
  expect(await draft.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(
    original.indexOf('[2] Same title'),
  );
  await expect(draft).toHaveValue(original);
  const wrong = original.replace(digests[1]!, digests[0]!);
  await draft.fill(wrong);
  await index.click();
  await expect(dialog.getByRole('note')).toHaveText('引文与参考条目的原件不一致');
  await button('关闭参考文献').click();
  const repair = page.getByLabel('为 [2] 回选文献');
  await expect(repair.locator('option:disabled')).toHaveCount(1);
  const correct = repair.locator('option').filter({ hasText: digests[1]!.slice(0, 8) });
  await repair.selectOption({ value: (await correct.getAttribute('value'))! });
  await expect(draft).toHaveValue(original);
  await expect(repair).toHaveCount(0);
  await button('撤销替换草稿').click();
  await expect(draft).toHaveValue(wrong);
  await draft.fill(original);
  const save = page.waitForEvent('download');
  await button('下载草稿').click();
  const md = Buffer.concat(await (await (await save).createReadStream()).toArray()).toString(
    'utf8',
  );
  expect(md).toContain('73%. [1]');
  expect(md).toContain('89%. [2]');
  for (const [i, digest] of digests.entries()) {
    const entry = md.split('\n').find((line) => line.startsWith('[' + (i + 1) + '] Same title'));
    expect(entry).toContain(digest);
  }
  const pair = page.getByRole('group', { name: '草稿引文来源' });
  const label = '#' + digests[1]!.slice(0, 8);
  const edited = '## 校对备忘\n' + original;
  await draft.fill(edited);
  for (const archive of [false, true]) {
    const drawer = !(await page.getByLabel('文献源侧栏').isVisible());
    if (drawer) await page.getByRole('button', { name: /^打开文献源/ }).click();
    const shelf = drawer
      ? page.getByRole('dialog', { name: '文献源列表' })
      : page.getByLabel('文献源侧栏');
    const search = shelf.getByLabel('搜索文献');
    await search.fill(label);
    await expect(shelf.getByRole('checkbox')).toHaveCount(1);
    const row = shelf.locator('.paper-row').filter({ hasText: label });
    if (archive) {
      await row.getByRole('button', { name: /更多操作/ }).click();
      page.once('dialog', (dialog) => dialog.accept());
      await row.getByRole('button', { name: '移除', exact: true }).click();
      await expect(row).toHaveCount(0);
      await shelf.locator('.shelf-archive summary').click();
      await expect(shelf.getByRole('button', { name: /恢复 #/ })).toContainText(label);
    } else {
      await row.getByRole('checkbox').uncheck();
    }
    await search.clear();
    if (drawer) await shelf.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(pair).toContainText(label);
    await expect(pair).toContainText('问答范围');
    await expect(pair.locator('[data-reader-return]')).toHaveCount(0);
    await pair.getByRole('button', { name: archive ? '恢复并勾选' : '重新勾选' }).press('Enter');
    await expect(pair.locator('summary')).toBeFocused();
    await expect(pair.locator('button b')).toHaveText(['72%', '89%']);
    await expect(draft).toHaveValue(edited);
    await pair.locator('button').last().press('Enter');
    await expect(page.getByLabel('切换阅读文献').locator('option:checked')).toContainText(label);
    await expect(page.getByRole('textbox', { name: '跳至页码' })).toHaveValue('2');
    await page.keyboard.press('Escape');
    await expect(pair.locator('button').last()).toBeFocused();
  }
  await page.reload();
  await button('写作与制图').click();
  await button('写作自查').click();
  await expect(draft).toHaveValue(edited);
  for (const index of [0, 1]) {
    await page.getByLabel('切换草稿引文').selectOption({ index });
    await expect(pair.locator('summary')).toContainText('#' + digests[index]!.slice(0, 8));
    await expect(pair.locator('button b')).toHaveText(['72%', index ? '89%' : '73%']);
  }
  expect(requests).toEqual([]);
});

test('a second import keeps the first report and offers a new report only on request', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 568, height: 320 } : { width: 1366, height: 768 });
  const requests: string[] = [];
  await page.route('**/api/**', (r) => {
    if (r.request().url().endsWith('/api/research/health'))
      return r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } });
    requests.push(r.request().url());
    return r.abort();
  });
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const reports = page.locator('.consistency');
  const first = page.waitForEvent('filechooser');
  await button('导入我的论文').press('Enter');
  await (await first).setFiles('examples/J12.pdf');
  await page.locator('.scan-launch[data-demo=false]').press('Enter');
  await expect(reports.first()).toContainText('不直接计算差值');
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function (this: File) {
      return new Promise<ArrayBuffer>((resolve, reject) => {
        window.addEventListener('resume-pdf', () => read.call(this).then(resolve, reject), {
          once: true,
        });
      });
    };
  });
  const trigger = button('上传 PDF 或 CSV');
  const cancel = button('取消本地 PDF 导入');
  const prompt = page.getByLabel('输入科研目标或问题');
  const resume = () => page.evaluate(() => window.dispatchEvent(new Event('resume-pdf')));
  async function choose(name: string, value: number) {
    const picker = page.waitForEvent('filechooser');
    await trigger.press('Enter');
    await (
      await picker
    ).setFiles(
      fixture(name, [
        ['Abstract', 'Model A accuracy was ' + value + '%.'],
        ['Results', 'Model A accuracy was 78%.'],
      ]),
    );
    await expect(cancel).toBeFocused();
    await expect(cancel).toBeInViewport({ ratio: 1 });
  }
  await choose('Cancelled', 61);
  await cancel.press('Enter');
  await expect(trigger).toBeFocused();
  await choose('Replication', 73);
  await resume();
  const scan = button('检测新论文：Replication');
  await expect(scan).toBeFocused();
  await expect(scan).toBeInViewport({ ratio: 1 });
  const previous = reports.first().locator('.cons-grid strong');
  await expect(previous).toHaveText(['81.2%', '84.5%']);
  for (const value of await previous.all()) await expect(value).toBeInViewport({ ratio: 1 });
  await expect(reports).toHaveCount(1);
  await expect(reports.first()).toContainText('J12');
  await expect(button('选择论文检测内部矛盾')).toBeEnabled();
  await scan.press('Enter');
  await expect(reports).toHaveCount(2);
  await expect(reports.last()).toBeFocused();
  await expect(reports.last().locator('.cons-grid strong')).toHaveText(['73%', '78%']);
  await expect(reports.first()).toContainText('不直接计算差值');
  await expect(scan).toHaveCount(0);
  await choose('Followup', 82);
  await prompt.fill('保留这行');
  await resume();
  await expect(button('已选 3 篇文献')).toBeVisible();
  await expect(prompt).toBeFocused();
  await expect(prompt).toHaveValue('保留这行');
  await expect(reports).toHaveCount(2);
  expect(requests).toEqual([]);
});
