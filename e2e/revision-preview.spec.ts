import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { fixture } from './pdf-fixture';

test.use({ serviceWorkers: 'block' });
test('the opening revision shows both source lines and follows the physical PDFs across a swap', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.route('**/api/research/agent/**', (r) => r.abort());
  await page.goto('/');
  const version = (id: number, accuracy: number) =>
    fixture('Study of model accuracy on benchmark sets and held out data 2405.00123v' + id, [
      ['Comparison', 'Abstract', 'Model B accuracy was 84%.'],
      ['Results', 'Model B accuracy was ' + accuracy + '%.'],
    ]);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入我的论文' }).click();
  await (await chooser).setFiles([version(1, 87), version(2, 86)]);
  await page
    .getByRole('button', { name: isMobile ? '发现相似文献，查看对比' : '查看差异', exact: true })
    .click();
  const preview = page.getByRole('region', { name: '首处修订摘录' });
  const citations = preview.getByRole('button');
  await expect(citations).toHaveCount(2);
  await expect(citations.nth(0)).toContainText('Model B accuracy was 87%.');
  await expect(citations.nth(1)).toContainText('Model B accuracy was 86%.');
  await expect(preview.locator('mark')).toHaveText(['7', '6']);
  for (const [index, reading] of ['87%', '86%'].entries()) {
    const citation = citations.nth(index);
    await expect(citation).toBeInViewport({ ratio: 1 });
    await citation.press('Enter');
    const context = page.getByRole('region', { name: '引用上下文' });
    await expect(context.locator('[aria-current=location]')).toContainText(reading);
    await expect(context.getByRole('region', { name: /PDF 原件第 2 页，.*高亮/ })).toBeVisible();
    await page.getByRole('button', { name: '返回版本对比' }).click();
    await expect(citation).toBeFocused();
  }
  await page.getByRole('button', { name: '交换对比版本' }).click();
  await expect(preview.locator('mark')).toHaveText(['6', '7']);
  await expect(page.getByLabel(/基准版本/).locator('option:checked')).toContainText('2405.00123v2');
  await expect(page.locator('.version-summary')).toContainText('建议保留 A · v2');
  await page.getByLabel(/目标版本/).selectOption({ index: 0 });
  await expect(preview).toHaveCount(0);
  await expect(page.getByText('请选择两个不同的版本。')).toBeVisible();
});

test('a pending second PDF is not missing, and a failed read stays recoverable after swapping sides', async ({
  page,
  isMobile,
}) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.route('**/api/research/agent/**', (r) => r.abort());
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('文献与版本').click();
  const source = (title: string, value: number) =>
    fixture(title, [
      [
        'Abstract',
        'Model B latency was ' + value + ' ms.',
        'The number was measured across thirty independent repetitions.',
      ],
    ]);
  const prefix = 'Experiment ' + 'chapter-'.repeat(12);
  await page
    .getByLabel('上传本地 PDF')
    .setInputFiles([
      source(prefix + 'Baseline', 1234),
      source(prefix + 'Revised', 3456),
      source('Reference', 5678),
    ]);
  await expect(page.locator('.batch-receipt')).toContainText('入库 3');
  await page.reload();
  await button('文献与版本').click();
  await expect(page.locator('.ingest-item').filter({ hasText: 'Reference' })).toBeVisible();
  // Only defer delivery of IDB values to the app. The backing store is intact for retry.
  await page.evaluate(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const req = get.call(this, key);
      if (this.name !== 'paper_pages' || !String(key).includes('upload-experiment')) return req;
      const pending = {} as { result?: unknown; onsuccess?: () => void };
      req.onsuccess = () => {
        const event = 'read:' + key;
        document.addEventListener(
          event,
          (e) => {
            pending.result = (e as CustomEvent).detail ? req.result : undefined;
            pending.onsuccess?.();
          },
          { once: true },
        );
        document.body.setAttribute('data-ready-' + key, 'true');
      };
      return pending as IDBRequest;
    };
  });
  await button('跨版本对比').click();
  const a = page.getByLabel(/基准版本/),
    b = page.getByLabel(/目标版本/);
  const options = await a.locator('option').allTextContents();
  await a.selectOption({ index: options.findIndex((s) => s.includes('Baseline')) });
  await b.selectOption({ index: options.findIndex((s) => s.includes('Revised')) });
  const base = await a.inputValue(),
    updated = await b.inputValue();
  const settle = async (key: string, ok: boolean) => {
    await expect(page.locator('body')).toHaveAttribute('data-ready-' + key, 'true');
    await page.evaluate(
      ({ key, ok }) => {
        document.body.removeAttribute('data-ready-' + key);
        document.dispatchEvent(new CustomEvent('read:' + key, { detail: ok }));
      },
      { key, ok },
    );
  };
  const status = page.locator('.comparison-message');
  await settle(base, true);
  await expect(status).toContainText('A 已读取');
  await expect(status).toContainText('B 读取中');
  await expect(button('重新读取')).toHaveCount(0);
  await button('交换对比版本').click();
  await expect(status).toContainText('A 读取中');
  await expect(status).toContainText('B 已读取');
  await settle(updated, false);
  await expect(status).toContainText('未读到文献 A 的全文');
  const retry = button('重新读取');
  await expect(retry).toBeInViewport({ ratio: 1 });
  await retry.press('Enter');
  await expect(button('正在重读…')).toBeFocused();
  await expect(button('正在重读…')).toBeDisabled();
  await expect(status).not.toContainText('未读到');
  await settle(updated, true);
  await expect(page.locator('.version-summary')).toBeVisible();
  await expect(page.locator('.ingest-compare')).toBeFocused();
  await expect(a).toHaveValue(updated);
  await expect(b).toHaveValue(base);
});

test('paragraph search recovers without losing the selected kind or discarding a matching query', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.route('**/api/research/agent/**', (r) => r.abort());
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('文献与版本').click();
  await button('跨版本对比').click();
  const filter = button('修订 3');
  await filter.press('Enter');
  const search = page.getByRole('searchbox', { name: '搜索对比段落' });
  const rows = page.locator('.version-hunk');
  await search.fill('Model Variations');
  await expect(rows).toHaveCount(0);
  const widen = button('查看其他类型的 1 段匹配');
  await expect(widen).toBeInViewport({ ratio: 1 });
  await expect(search).toBeInViewport({ ratio: 1 });
  await widen.press('Enter');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('Model Variations');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Model Variations');
  await expect(button('全部 10')).toHaveAttribute('aria-pressed', 'true');
  await filter.click();
  await search.fill('no matching section 654321');
  await expect(widen).toHaveCount(0);
  await button('清除关键词，查看修订段落').click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveCount(3);
  await search.fill('significantly');
  await expect(page.locator('.version-hit')).toHaveCount(2);
  await expect(page.locator('.version-find [role=status]')).toContainText('1 段');
  await button('清除段落搜索').click();
  await expect(search).toBeFocused();
  await search.fill('Model Variations');
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(rows).toHaveCount(3);
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
});

test('matching titles identify both files before a reversible version choice', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 568, height: 320 } : { width: 1366, height: 768 });
  const requests: string[] = [];
  await page.route('**/api/**', (r) => {
    if (r.request().url().endsWith('/api/research/health'))
      return r.fulfill({ json: { defaultLlmConfigured: false } });
    requests.push(r.request().url());
    return r.abort();
  });
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const title = 'Experiment Alpine same title and data';
  const files = [73, 79].map((value) =>
    fixture(title, [
      [
        'Analysis',
        'Abstract',
        'Model A accuracy was 72%.',
        'Model B accuracy was 81%.',
        'Model C accuracy was 84%.',
        'Model D accuracy was 91%.',
      ],
      [
        'Results',
        'Model A accuracy was ' + value + '%.',
        'Model B accuracy was 83%.',
        'Model C accuracy was 89%.',
        'Model D accuracy was 93%.',
      ],
    ]),
  );
  const [oldId, newId] = files.map(
    (f) => '#' + createHash('sha256').update(f.buffer).digest('hex').slice(0, 8),
  );
  const pick = async (name: string, i: number) => {
    const chooser = page.waitForEvent('filechooser');
    await button(name).press('Enter');
    await (await chooser).setFiles(files[i]!);
  };
  await pick('导入我的论文', 0);
  await page.locator('.scan-launch[data-demo=false]').press('Enter');
  const report = page.locator('.consistency');
  await expect(report).toContainText('73%');
  await pick('上传 PDF 或 CSV', 1);
  const compare = button(isMobile ? '发现相似文献，查看对比' : '查看差异');
  await expect(compare).toBeFocused();
  await expect(compare).toBeInViewport({ ratio: 1 });
  const pairValues = report.locator('.cons-grid strong');
  await expect(pairValues).toHaveText(['72%', '73%']);
  for (const number of await pairValues.all()) await expect(number).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: /检测新论文/ })).toHaveCount(0);
  if (isMobile) {
    await expect(page.getByRole('status').filter({ hasText: '已入库' })).toContainText(newId!);
    await expect(page.locator('.composer-note')).toBeInViewport({ ratio: 1 });
  } else {
    const pair = page.locator('.duplicate-pair');
    await expect(pair.locator('bdi')).toHaveText([oldId + ' · ' + title, newId + ' · ' + title]);
    await expect(pair.locator('em')).toHaveCount(1);
    const keep = pair.locator('summary > span').filter({ hasText: '推荐' });
    const keepId = (await keep.innerText()).includes(oldId!) ? oldId : newId;
    const message = new Promise<string>((resolve) =>
      page.once('dialog', async (d) => {
        resolve(d.message());
        await d.dismiss();
      }),
    );
    await button('保留推荐版本').press('Enter');
    const lines = (await message).split('\n');
    expect(lines[0]).toContain(keepId);
    expect(lines[1]).toContain(keepId === oldId ? newId : oldId);
    expect(lines[2]).toContain('取消可保留两份');
  }
  await compare.press('Enter');
  await expect(page.getByLabel(/基准版本/).locator('option:checked')).toContainText(oldId!);
  await expect(page.getByLabel(/目标版本/).locator('option:checked')).toContainText(newId!);
  await page.keyboard.press('Escape');
  await expect(compare).toBeFocused();
  await expect(button('已选 2 篇文献')).toBeVisible();
  await expect(report).toHaveCount(1);
  await expect(report).toContainText(oldId!);
  const source = report.getByRole('button', { name: /定位.*73%/ }).first();
  await source.press('Enter');
  await expect(page.getByLabel('切换阅读文献').locator('option:checked')).toContainText(oldId!);
  await expect(page.locator('.reader-line[aria-current=location] mark')).toHaveText('73');
  await page.keyboard.press('Escape');
  await expect(source).toBeFocused();
  expect(requests).toEqual([]);
});

async function revisionPair(page: Page, isMobile: boolean) {
  await page.setViewportSize(isMobile ? { width: 568, height: 320 } : { width: 1366, height: 768 });
  const requests: string[] = [];
  await page.route('**/api/**', (r) => {
    if (r.request().url().endsWith('/api/research/health'))
      return r.fulfill({ json: { defaultLlmConfigured: false } });
    requests.push(r.request().url());
    return r.abort();
  });
  await page.goto('/');
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: (s: string) => (document.body.dataset.copied = s) },
    }),
  );
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const version = (value: number) =>
    fixture('Alpine study', [
      [
        'Analysis',
        'Abstract',
        'Model A accuracy was 72%.',
        'Model B accuracy was 81%.',
        'Model C accuracy was 84%.',
        'Model D accuracy was 91%.',
      ],
      [
        'Results',
        'Model A accuracy was ' + value + '%.',
        'Model B accuracy was 83%.',
        'Model C accuracy was 89%.',
        'Model D accuracy was 93%.',
        ...(value === 79 ? ['Updated.'] : []),
      ],
    ]);
  const original = version(73);
  const hash = createHash('sha256').update(original.buffer).digest('hex');
  const id = '#' + hash.slice(0, 8);
  const pick = async (name: string, file: ReturnType<typeof fixture>) => {
    const chooser = page.waitForEvent('filechooser');
    await button(name).press('Enter');
    await (await chooser).setFiles(file);
  };
  await pick('导入我的论文', original);
  async function archiveFirst() {
    await pick('上传 PDF 或 CSV', version(79));
    await expect(button('已选 2 篇文献')).toBeVisible();
    if (isMobile) await page.getByRole('button', { name: /^打开文献源/ }).click();
    const decision = new Promise<string>((resolve) =>
      page.once('dialog', async (d) => {
        resolve(d.message());
        await d.accept();
      }),
    );
    await button('保留推荐版本').press('Enter');
    expect((await decision).split('\n')[1]).toContain(id);
    await expect(page.getByText(/已保留.*另一份已移至回收站/).first()).toBeVisible();
    if (isMobile)
      await page
        .getByRole('dialog', { name: '文献源列表' })
        .getByRole('button', { name: '关闭', exact: true })
        .press('Enter');
    if (!isMobile)
      await expect(page.getByRole('button', { name: /已保留.*另一份已移至回收站/ })).toBeFocused();
  }
  return { archiveFirst, button, id, hash, requests };
}

test('an archived report restores only its own PDF and labels historical exports', async ({
  page,
  isMobile,
}) => {
  const { archiveFirst, button, id, hash, requests } = await revisionPair(page, isMobile);
  await page.locator('.scan-launch[data-demo=false]').press('Enter');
  const report = page.locator('.consistency');
  const link = report.getByRole('button', { name: /定位.*73%/ }).first();
  await expect(link).toBeEnabled();
  await archiveFirst();
  const restore = report.getByRole('button', { name: '恢复原件：' + id + ' · Alpine study' });
  await expect(restore).toBeInViewport({ ratio: 1 });
  await expect(report).toContainText('原件在回收站');
  await expect(report).not.toContainText('79%');
  await expect(link).toBeDisabled();
  const download = async () => {
    const scope = report.getByRole('button', { name: /检测范围/ });
    await scope.press('Enter');
    const exported = page.waitForEvent('download');
    const save = button('导出全部复核记录 · TXT');
    await save.press('Enter');
    const txt = await readFile(await (await exported).path(), 'utf8');
    await save.press('Escape');
    return txt;
  };
  const historical = await download();
  await button('复制对照').press('Enter');
  const copied = await page.locator('body').getAttribute('data-copied');
  for (const text of [historical, copied]) {
    expect(text).toContain('原件在回收站');
    expect(text).toContain(hash);
    expect(text).toContain('73%');
    expect(text).not.toContain('79%');
  }
  await restore.press('Enter');
  await expect(link).toBeEnabled();
  await expect(button('复制对照')).toBeVisible();
  await expect(report.locator('.cons-grid button').first()).toBeFocused();
  await expect(button('已选 1 篇文献')).toBeVisible();
  await expect(page.getByText(/已保留.*另一份已移至回收站/)).toHaveCount(0);
  await link.press('Enter');
  await expect(page.getByLabel('切换阅读文献').locator('option:checked')).toContainText(id);
  await expect(page.locator('.reader-line[aria-current=location] mark')).toHaveText('73');
  await page.keyboard.press('Escape');
  await expect(link).toBeFocused();
  const latest = await download();
  expect(latest).not.toContain('回收站');
  expect(latest).toContain(hash);
  expect(latest).toContain('73%');
  expect(requests).toEqual([]);
});

test('an archived excerpt cannot open the same-title replacement or lose its numeric anchor', async ({
  page,
  isMobile,
}) => {
  const { archiveFirst, button, id, requests } = await revisionPair(page, isMobile);
  const prompt = page.getByLabel('输入科研目标或问题');
  await expect(page.locator('.scan-launch[data-demo=false]')).toBeVisible();
  await prompt.fill('Results Model A accuracy');
  await prompt.press('Enter');
  const first = page.getByRole('button', { name: /^打开证据 E1 ·/ }).first();
  const second = page.getByRole('button', { name: /^打开证据 E2 ·/ }).first();
  await expect(first).toBeVisible();
  await prompt.fill('保留这条未发送的问题');
  await archiveFirst();
  await expect(page.locator('.extract .note-link')).toHaveCount(0);
  await expect(first).toHaveAccessibleName(/原件在回收站/);
  await second.press('Enter');
  const dialog = page.getByRole('dialog', { name: '原件在回收站' });
  await expect(dialog).toContainText('E2 · 第 1 页');
  await expect(dialog).toContainText(id);
  await expect(page.getByLabel('切换阅读文献')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(second).toBeFocused();
  await expect(dialog).toHaveCount(0);
  await expect(second).not.toHaveAttribute('data-citation-active', 'true');
  const number = page.locator('.extract-measure').filter({ hasText: '73' }).first();
  await number.press('Enter');
  await expect(dialog).toContainText('E1 · 第 2 页');
  const restore = button('恢复并定位');
  await expect(restore).toBeInViewport({ ratio: 1 });
  await restore.press('Enter');
  const current = page.locator('.reader-line[aria-current=location]');
  await expect(page.getByLabel('切换阅读文献').locator('option:checked')).toContainText(id);
  await expect(current).toContainText('73%');
  await expect(current.locator('mark')).toContainText('73');
  await page.keyboard.press('Escape');
  await expect(number).toBeFocused();
  async function visibleEvidence(index: number, value: string) {
    const excerpt = page.locator('.extract').nth(index);
    const title = excerpt.locator('.extract-meta');
    const measure = excerpt.locator('.extract-measure').filter({ hasText: value }).first();
    await expect(title).toBeInViewport({ ratio: 1 });
    await expect(measure).toBeInViewport({ ratio: 1 });
    const picker = await page.locator('.extract-count').boundingBox();
    expect((await title.boundingBox())!.y).toBeGreaterThanOrEqual(picker!.y + picker!.height);
    await expect(button('发送')).toBeInViewport({ ratio: 1 });
  }
  await visibleEvidence(0, '73');
  await expect(first).toContainText(id);
  await expect(button('已选 1 篇文献')).toBeVisible();
  await expect(prompt).toHaveValue('保留这条未发送的问题');
  await expect(page.locator('.extract .note-link')).toHaveCount(2);
  await second.press('Enter');
  await expect(current).toContainText('72%');
  await page.keyboard.press('Escape');
  await expect(second).toBeFocused();
  await visibleEvidence(1, '72');
  const draft = '保留未发送的多行问题，检查当前选中数字。'.repeat(6);
  await prompt.fill(draft);
  await number.press('Enter');
  await expect(current).toContainText('73%');
  await page.keyboard.press('Escape');
  await expect(number).toBeFocused();
  await visibleEvidence(0, '73');
  await expect(prompt).toHaveValue(draft);
  const unselected = page.locator('.extract .note-link').first();
  await unselected.press('Enter');
  const blocked = page.locator('.draft-arrival');
  await expect(blocked).toBeFocused();
  await expect(blocked).toBeInViewport({ ratio: 1 });
  await expect(blocked).toContainText('未插入');
  await expect(blocked).toContainText(id);
  await expect(page.getByLabel('学术草稿', { exact: true })).toHaveValue('');
  await blocked.getByRole('button', { name: '返回问答' }).press('Enter');
  await expect(unselected).toBeFocused();
  await expect(button('已选 1 篇文献')).toBeVisible();
  await expect(prompt).toHaveValue(draft);
  expect(requests).toEqual([]);
});

test('the excerpt draft button accepts a pointer independently of its reader link', async ({
  page,
  isMobile,
}) => {
  const { hash, requests } = await revisionPair(page, isMobile);
  const prompt = page.getByLabel('输入科研目标或问题');
  await expect(page.locator('.scan-launch[data-demo=false]')).toBeVisible();
  await prompt.fill('Results Model A accuracy');
  await prompt.press('Enter');
  await prompt.fill('保留未发送的问题');
  const insert = page.locator('.extract').first().getByRole('button', { name: '带出处插入草稿' });
  await insert.scrollIntoViewIfNeeded();
  if (isMobile) await insert.tap();
  else await insert.click();
  const draft = page.getByLabel('学术草稿', { exact: true });
  await expect(draft).toBeVisible();
  const value = await draft.inputValue();
  expect(value).toContain('第 2 页');
  expect(value).toContain('Model A accuracy was 73%.');
  expect(value).toContain('PDF SHA-256: ' + hash);
  expect(value).not.toContain('72%');
  await expect(page.getByLabel('切换阅读文献')).toHaveCount(0);
  const receipt = page.locator('.draft-arrival');
  async function seeExcerpt(pageNumber: number) {
    await expect(receipt).toBeFocused();
    await expect(receipt).toBeInViewport({ ratio: 1 });
    await expect(receipt).toContainText('第 ' + pageNumber + ' 页');
    await expect(draft).toBeInViewport({ ratio: 0.4 });
    const top = (await draft.boundingBox())!.y;
    const bar = await page.locator('.studio-bar').boundingBox();
    expect(top).toBeGreaterThanOrEqual(bar!.y + bar!.height);
    expect(top + 100).toBeLessThanOrEqual(page.viewportSize()!.height);
  }
  await seeExcerpt(2);
  await expect(receipt).toContainText('已插入原文 [1]');
  await page.keyboard.press('Escape');
  await expect(insert).toBeFocused();
  await expect(prompt).toHaveValue('保留未发送的问题');
  await insert.press('Enter');
  await seeExcerpt(2);
  await expect(receipt).toContainText('未重复插入');
  await expect(draft).toHaveValue(value);
  const prior = '既有笔记和未发表的想法。\n'.repeat(44) + '\n' + value;
  await draft.fill(prior);
  await page.locator('.studio-bar').getByRole('button', { name: '关闭', exact: true }).click();
  const second = page.locator('.extract').nth(1).getByRole('button', { name: '带出处插入草稿' });
  await second.press('Enter');
  await seeExcerpt(1);
  await expect(draft).toHaveValue(/72%/);
  expect(await draft.evaluate((e) => (e as HTMLTextAreaElement).scrollTop)).toBeGreaterThan(0);
  const updated = await draft.inputValue();
  expect(updated).toContain('73%');
  expect(updated.split(hash)).toHaveLength(2);
  await receipt.getByRole('button', { name: '撤销插入' }).click();
  await expect(draft).toHaveValue(prior);
  await expect(receipt).toContainText('已撤销插入');
  await expect(receipt).toBeFocused();
  await expect(receipt).toBeInViewport({ ratio: 1 });
  await expect(receipt.getByRole('button', { name: '撤销插入' })).toHaveCount(0);
  if (!isMobile) {
    await insert.press('Enter');
    await seeExcerpt(2);
    await expect(receipt).toContainText('未重复插入');
    await expect(draft).toHaveValue(prior);
    await page.keyboard.press('Escape');
    await expect(insert).toBeFocused();
  }
  expect(requests).toEqual([]);
});
