import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { fixture } from './pdf-fixture';

test.use({ serviceWorkers: 'block' });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/research/health', (route) =>
    route.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.goto('/');
});

test('reader keeps the selected passage, type settings and keyboard focus across visits', async ({
  page,
}) => {
  const open = button(page, '查看示例原文');
  const setup = button(page, '阅读排版');
  const current = page.locator('.reader-line[aria-current="location"]');
  const sheet = page.locator('.reading-page').first();
  const measure = () =>
    current.evaluate((node) => {
      const style = getComputedStyle(node);
      return { size: parseFloat(style.fontSize), leading: parseFloat(style.lineHeight) };
    });
  const paperColor = () => sheet.evaluate((node) => getComputedStyle(node).backgroundColor);
  await open.press('Enter');
  await expect(current).toContainText('41.8 BLEU');
  const initial = await measure();
  const color = await paperColor();
  await setup.click();
  await button(page, '大').click();
  await button(page, '宽松').click();
  await button(page, '暖纸').click();
  const large = await measure();
  expect(large.size).toBeGreaterThan(initial.size);
  expect(large.leading / large.size).toBeGreaterThan(initial.leading / initial.size);
  await expect.poll(paperColor).not.toBe(color);
  await page.keyboard.press('Escape');
  await expect(setup).toBeFocused();
  await expect(setup).toHaveAttribute('aria-expanded', 'false');
  await expect(current).toBeInViewport();
  await button(page, '双语联动').click();
  await expect(page.locator('.parallel-source mark').first()).toBeVisible();
  await page.reload();
  await open.click();
  await expect(current).toBeVisible();
  expect(await measure()).toEqual(large);
  await setup.click();
  await expect(button(page, '暖纸')).toHaveAttribute('aria-pressed', 'true');
  await button(page, '恢复默认').click();
  expect(await measure()).toEqual(initial);
  await expect.poll(paperColor).toBe(color);
});

test('split width follows pointer, keyboard and tool changes and respects narrow screens', async ({
  page,
  isMobile,
}) => {
  if (!isMobile) await page.setViewportSize({ width: 1366, height: 768 });
  await button(page, '精读').click();
  const handle = page.getByRole('separator', { name: '调整问答与工作台宽度' });
  const chat = page.getByRole('region', { name: '科研对话区' });
  const studio = page.getByLabel('科研工作台右侧面板');
  await expect(button(page, '阅读排版')).toBeVisible();
  if (isMobile) {
    await expect(handle).toBeHidden();
    await expect(chat).toBeHidden();
    await expect(studio).toBeInViewport();
    await button(page, '问答').click();
    await expect(button(page, '查看示例原文')).toBeInViewport();
    return;
  }
  const width = () => chat.evaluate((el) => el.clientWidth);
  const before = await width();
  await handle.press('ArrowRight');
  expect(await width()).toBe(before + 16);
  await handle.press('Enter');
  expect(await width()).toBe(before);
  const rect = await handle.boundingBox();
  if (!rect) throw Error('Missing divider');
  const y = rect.y + rect.height / 2;
  await page.mouse.move(rect.x, y);
  await page.mouse.down();
  await page.mouse.move(rect.x + 100, y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(width).toBe(before + 100);
  await button(page, '图谱').click();
  await button(page, '全宽展开').click();
  await expect(handle).toBeHidden();
  await button(page, '还原分栏').click();
  expect(await width()).toBe(before + 100);
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect.poll(() => studio.evaluate((el) => el.clientWidth)).toBeGreaterThanOrEqual(640);
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect.poll(width).toBe(before + 100);
  await handle.dblclick();
  await expect.poll(width).toBe(before);
});

test('jumping to a different excerpt and returning preserves the citation and focus', async ({
  page,
}) => {
  await page
    .getByRole('button', { name: /提取数据/ })
    .first()
    .click();
  const jump = page.getByLabel('跳到候选片段');
  const second = page.getByRole('button', { name: /^打开证据 E2\b/ });
  await jump.selectOption({ label: await jump.locator('option').nth(2).innerText() });
  await expect(second).toBeFocused();
  await expect(second).toBeInViewport({ ratio: 0.98 });
  await second.press('Enter');
  await expect(page.getByRole('region', { name: '引用上下文' })).toContainText('E2');
  await button(page, '返回问答').click();
  await expect(second).toBeFocused();
  await expect(second).toBeInViewport({ ratio: 0.98 });
});

test('filtering the library leaves the full A/B choices and swapping them reverses the order', async ({
  page,
}) => {
  await button(page, '文献与版本').click();
  const input = page.getByLabel('筛选文献库');
  const read = button(page, '打开精读');
  await expect(read).toHaveCount(3);
  await input.fill('1706.03762v7');
  await expect(read).toHaveCount(1);
  await input.fill('no-such-paper');
  await expect(read).toHaveCount(0);
  await button(page, '清除筛选').click();
  await expect(read).toHaveCount(3);
  await button(page, '跨版本对比').click();
  const a = page.getByLabel(/基准版本/),
    b = page.getByLabel(/目标版本/);
  const oldA = await a.inputValue(),
    oldB = await b.inputValue();
  expect(oldA).not.toBe(oldB);
  await button(page, '交换对比版本').click();
  await expect(a).toHaveValue(oldB);
  await expect(b).toHaveValue(oldA);
});

test('the example follows both citation directions without changing the workspace', async ({
  page,
}) => {
  await button(page, '图谱').click();
  await button(page, '查看示例图谱').click();
  const chart = page.getByLabel('可滚动引用图谱');
  const links = page.getByRole('group', { name: '相邻文献' });
  await links.getByRole('button', { name: /沿被引文献跳转至 BERT:/ }).click();
  await expect(chart).toBeFocused();
  await expect(chart.getByRole('button', { name: /^BERT:/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await links.getByRole('button', { name: /沿参考文献跳转至 Attention Is All You Need/ }).click();
  await expect(chart.getByRole('button', { name: 'Attention Is All You Need' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await button(page, '返回工作区图谱').click();
  await expect(links).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: '工作区引用网络 · 0 篇 · 0 条引用' }),
  ).toBeVisible();
});

test('the plotted column, caption, swatches and downloaded SVG are synchronized', async ({
  page,
}) => {
  await button(page, '写作与制图').click();
  await button(page, '查看数据表').click();
  const table = page.getByRole('table', { name: '制图数据' });
  await expect(table.getByRole('cell', { name: '28.4' })).toBeVisible();
  await button(page, '以 Latency_ms 为指标').click();
  await expect(page.getByLabel('指标列')).toHaveValue('Latency_ms');
  await expect(button(page, '以 Latency_ms 为指标')).toHaveAttribute('aria-pressed', 'true');
  await button(page, '收起数据表').click();
  await button(page, '切换为折线图').click();
  await expect(page.getByLabel('图表类型')).toHaveValue('line');
  await page.getByLabel('期刊主题').selectOption('okabeIto');
  await expect(page.locator('.viz-swatches i').first()).toHaveCSS(
    'background-color',
    'rgb(0, 114, 178)',
  );
  await expect(page.locator('figcaption#viz-caption')).toContainText('Latency_ms');
  const downloading = page.waitForEvent('download');
  await button(page, '下载 SVG').click();
  const svg = await readFile(await (await downloading).path(), 'utf8');
  expect(svg).toContain('Latency_ms');
  expect(svg.toUpperCase()).toContain('#0072B2');
  const png = page.waitForEvent('download');
  await button(page, '导出 3× PNG').click();
  const bytes = await readFile(await (await png).path());
  const view = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
  expect(bytes.subarray(1, 4).toString()).toBe('PNG');
  expect(bytes.readUInt32BE(16)).toBe(Number(view?.[1]) * 3);
  expect(bytes.readUInt32BE(20)).toBe(Number(view?.[2]) * 3);
});

test('add headings before the bibliography and download the actual manuscript', async ({
  page,
}) => {
  await button(page, '写作与制图').click();
  await button(page, '写作自查').click();
  const draft = page.getByLabel('学术草稿', { exact: true });
  await draft.fill('## 引言\n第一段 [4]。\n\n## 参考文献\n[4] 示例条目');
  await button(page, '在正文末尾添加标题 方法设计').click();
  await expect(draft).toBeFocused();
  await page.keyboard.insertText('保留手稿内容。');
  const content = await draft.inputValue();
  expect(content).toContain('## 方法设计\n\n保留手稿内容。\n\n## 参考文献\n[4] 示例条目');
  await expect(page.getByText('未匹配文献库条目 · [4]')).toBeVisible();
  const downloading = page.waitForEvent('download');
  await button(page, '下载草稿').click();
  const file = await downloading;
  expect(file.suggestedFilename()).toMatch(/\.md$/);
  expect(await readFile(await file.path(), 'utf8')).toBe(content);
});

test('a CSV dropped on the cover and the chart share the same parsed rows and columns', async ({
  page,
  isMobile,
}) => {
  const records = Array.from(
    { length: 28 },
    (_, i) => `"run, ${i + 1}",${i + 1},${(i + 1) * 2}`,
  ).join('\n');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'custom.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Method,Time,Size\n' + records),
    });
  await expect(page.getByText('28 行 × 3 列').first()).toBeVisible();
  if (!isMobile)
    await expect(page.getByRole('table', { name: '表格内容预览' })).toContainText('run, 1');
  await button(page, '打开实验制图').click();
  await button(page, '查看数据表').click();
  const table = page.getByRole('table', { name: '制图数据' });
  await expect(table.getByRole('cell', { name: 'run, 1', exact: true })).toBeVisible();
  await button(page, '下一页数据').click();
  await expect(table.getByRole('cell', { name: 'run, 28' })).toBeVisible();
  await expect(table.getByRole('cell', { name: '56' })).toBeVisible();
  await expect(button(page, '下一页数据')).toBeDisabled();
  await button(page, '上一页数据').click();
  await expect(table.getByRole('cell', { name: 'run, 1', exact: true })).toBeVisible();
});

test('audit search is reversible and clearing records requires a deliberate second click', async ({
  page,
}) => {
  const input = page.getByLabel('输入科研目标或问题');
  for (let i = 0; i < 4; i++) {
    await input.fill('Transformer 训练记录 ' + i);
    await button(page, '发送').click();
    await expect(page.locator('.research-turn')).toHaveCount(i + 1);
    await expect(page.locator('.answer-status').last()).not.toHaveAttribute(
      'data-state',
      'pending',
    );
  }
  await button(page, '审计与配置').click();
  const filter = page.getByLabel('搜索问答记录');
  await filter.fill('训练记录 2');
  const records = page.getByRole('group', { name: '问答记录' }).getByRole('button');
  await expect(records).toHaveCount(1);
  await expect(records).toHaveText('Transformer 训练记录 2');
  await button(page, '清空').click();
  await button(page, '取消').click();
  await filter.clear();
  await expect(records).toHaveCount(4);
  await button(page, '清空').click();
  await button(page, '确认清空').click();
  await expect(page.getByRole('heading', { name: '还没有问答记录' })).toBeVisible();
});

test('projected figures are readable, zoom by keyboard and return to the unmodified chart', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await button(page, '写作与制图').click();
  const open = button(page, '专注展示');
  await open.press('Enter');
  const dialog = page.getByRole('dialog', { name: '专注展示' });
  const stage = dialog.getByRole('region', { name: '展示画布' });
  const picture = dialog.getByRole('img');
  await expect(stage).toBeFocused();
  await expect(dialog).toContainText('演示数据');
  await expect(dialog.locator('p[lang=zh-CN]')).toContainText('BLEU');
  await expect(dialog.locator('p[lang=en]')).toContainText('BLEU');
  await expect(button(page, '退出展示').locator('svg')).toBeVisible();
  await expect
    .poll(() => picture.evaluate((node: HTMLImageElement) => node.naturalWidth))
    .toBeGreaterThan(0);
  const width = () => picture.evaluate((el) => el.clientWidth);
  const original = await width();
  await page.keyboard.press('=');
  await expect.poll(width).toBeGreaterThan(original);
  await page.keyboard.press('0');
  await expect.poll(width).toBe(original);
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(picture).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
  await expect(page.getByLabel('图表类型')).toHaveValue('bar');
  const toolbar = await Promise.all(
    ['专注展示', '下载 SVG', '导出 3× PNG'].map((name) =>
      button(page, name).evaluate((el) => el.getBoundingClientRect().top),
    ),
  );
  expect(Math.max(...toolbar) - Math.min(...toolbar)).toBeLessThan(2);
  await button(page, '方法架构图').click();
  await open.click();
  await expect(dialog).toContainText('Mermaid');
  await expect(dialog.locator('footer')).toHaveCount(0);
  await button(page, '退出展示').click();
  await expect(open).toBeFocused();
});

test('a long model name stays accessible on a narrow screen and the browser tint tracks the saved theme', async ({
  page,
}) => {
  const model = 'Test-Long-Research-Model-Name';
  const requests: string[] = [];
  await page.route('**/api/research/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/health'))
      return route.fulfill({ json: { defaultLlmConfigured: true, defaultModel: model } });
    requests.push(path);
    return route.abort();
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.reload();
  const connection = page.getByRole('button', { name: new RegExp(model) });
  await expect(connection).toBeInViewport({ ratio: 0.99 });
  await expect(connection.getByText('云端模型', { exact: true })).toBeVisible();
  const tint = page.locator('meta[name="theme-color"]');
  const background = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
  const light = await background();
  expect(light).toMatch(/^#fff(?:fff)?$/i);
  await expect(tint).toHaveAttribute('content', light);
  await button(page, '切换到深色').click();
  const dark = await background();
  expect(dark).toBeTruthy();
  expect(dark).not.toEqual(light);
  await expect(tint).toHaveAttribute('content', dark);
  await page.reload();
  await expect(button(page, '切换到浅色')).toBeVisible();
  await expect(tint).toHaveAttribute('content', dark);
  await button(page, '切换到浅色').click();
  await expect(tint).toHaveAttribute('content', light);
  await button(page, '下一条证据').click();
  await button(page, '查看示例原文').click();
  await expect(page.locator('[aria-current=location] mark')).toContainText('28.4 BLEU');
  await button(page, '图谱').click();
  await button(page, '查看示例图谱').click();
  await button(page, '写作与制图').click();
  await button(page, '专注展示').click();
  await expect(page.getByRole('dialog', { name: '专注展示' })).toBeVisible();
  expect(requests).toEqual([]);
});

test('search in a long revision keeps all matched words and opens the original text', async ({
  page,
}) => {
  await button(page, '文献与版本').click();
  await button(page, '跨版本对比').click();
  const search = page.getByRole('searchbox', { name: '搜索对比段落' });
  await search.fill('significantly');
  const first = page.locator('.version-hunk').first();
  const hits = first.locator('.version-hit');
  await expect(hits).toHaveText(['significantly', 'significantly']);
  await expect(first).not.toContainText('The dominant sequence');
  const show = first.getByRole('button', { name: '展开整段' });
  await show.press('Enter');
  await expect(first).toContainText('The dominant sequence');
  await expect(hits).toHaveText(['significantly', 'significantly']);
  const close = first.getByRole('button', { name: '收起整段' });
  await expect(close).toBeFocused();
  await close.click();
  await expect(first).not.toContainText('The dominant sequence');
  await search.fill('attention mechanism');
  await expect(hits).toHaveCount(3);
  await expect(first.locator('.version-hit mark')).toContainText('attention mechanism');
  await first.getByRole('button', { name: /查看版本 B/ }).click();
  await expect(page.locator('[aria-current=location]')).toContainText('attention mechanism');
  await button(page, '返回版本对比').click();
  await expect(search).toHaveValue('attention mechanism');
  await search.clear();
  await expect(first).toContainText('The dominant sequence');
  await expect(first.locator('.version-skip')).toHaveCount(0);
});

test('stable library search keeps the matched paper and its actions in view across a reader visit', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 });
  const prefix =
    'Comparative_Evaluation_of_Experiments_with_Multiple_Benchmarks_and_Statistical_Evidence_';
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST') posts.push(r.url());
  });
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      ['2024_Baseline', '2025_Replication', '2026_Validation'].map((suffix, i) =>
        fixture(prefix + suffix, [
          ['Abstract', 'Model ' + (i + 1) + ' accuracy was 87%.'],
          ['Results', 'Model ' + (i + 1) + ' accuracy was 84%.'],
        ]),
      ),
    );
  await expect(page.locator('.scan-launch[data-demo=false]')).toBeVisible();
  await button(page, '文献与版本').click();
  const items = page.locator('.ingest-item');
  await expect(items).toHaveCount(3);
  const input = page.getByLabel('筛选文献库');
  await page.locator('.ingest-view').evaluate(async (panel) => {
    await Promise.all(panel.getAnimations().map((animation) => animation.finished));
  });
  const before = await input.boundingBox();
  await input.fill('replication');
  await expect(items).toHaveCount(1);
  expect(await input.boundingBox()).toEqual(before);
  const target = page.getByRole('group', { name: /2025_Replication/ });
  await expect(target.locator('mark')).toHaveText('Replication');
  const read = target.getByRole('button', { name: '打开精读' });
  await expect(read).toBeInViewport({ ratio: 1 });
  await expect(target.getByRole('button', { name: '版本对比' })).toBeInViewport({ ratio: 1 });
  await read.press('Enter');
  await button(page, '返回文献与版本').click();
  await expect(read).toBeFocused();
  await expect(input).toHaveValue('replication');
  await input.fill('missing [verbatim]');
  await button(page, '清除筛选').press('Enter');
  await expect(input).toBeFocused();
  await expect(items).toHaveCount(3);
  await expect(items.locator('mark')).toHaveCount(0);
  expect(posts).toEqual([]);
});

test('audit jump reveals the exact quarantined turn before exports and survives stale filters', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
  );
  const delta = 'Alpine produced 42 fruits, Coast produced 76 fruits.';
  let requests = 0;
  await page.route('**/api/research/agent/stream', (r) => {
    requests++;
    return r.fulfill({
      contentType: 'text/event-stream',
      body: 'data: ' + JSON.stringify({ delta }) + '\n\ndata: [DONE]\n\n',
    });
  });
  await page.reload();
  await expect(page.locator('.model-select')).toContainText('controlled');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture('Orchid Study', [
        [
          'Harvest Measurements',
          'OrchidDelta trial. Trees produced 76 fruits in group Alpine and 42 fruits in group',
          'Coast. Weather conditions were recorded separately.',
        ],
      ]),
    );
  await expect(page.locator('.scan-launch[data-demo=false]')).toBeVisible();
  const goal = (i: number) => 'OrchidDelta Alpine fruits ' + i + ' · 核对两组测量值';
  for (let i = 1; i <= 5; i++) {
    await page.getByLabel('输入科研目标或问题').fill(goal(i));
    await button(page, '发送').click();
    await expect(page.locator('.research-turn')).toHaveCount(i);
    await expect(page.locator('.answer-status').last()).toContainText('草稿已隔离');
  }
  const jumps = button(page, '查看本轮审计');
  await jumps.first().click();
  const entry = page.locator('.audit-entry');
  const strip = page.getByRole('group', { name: '问答记录' });
  await expect(strip.getByRole('button', { name: goal(1) })).toBeInViewport({ ratio: 0.99 });
  await expect(entry.locator('.audit-verdict')).toContainText('草稿已隔离');
  await expect(entry.locator('.audit-verdict')).toBeInViewport({ ratio: 1 });
  await expect(entry.locator('.audit-blocks')).toContainText(/42.*76/);
  await expect(entry.locator('.audit-draft summary')).toBeInViewport({ ratio: 1 });
  await expect(entry.locator('.audit-steps summary')).toBeInViewport({ ratio: 0.99 });
  await entry.locator('.audit-draft summary').click();
  await expect(entry.getByText(delta, { exact: true })).toBeVisible();
  const filter = page.getByLabel('搜索问答记录');
  await filter.fill('fruits 3');
  await expect(entry.locator('strong').first()).toHaveText(goal(3));
  await expect(entry.getByText(delta, { exact: true })).not.toBeVisible();
  if (!isMobile) {
    await jumps.nth(1).click();
    await expect(entry.locator('strong').first()).toHaveText(goal(2));
    await expect(filter).toHaveValue('');
    await expect(page.locator('.studio-bar h2')).toBeFocused();
  }
  const saved = page.waitForEvent('download');
  await button(page, '导出 JSON').click();
  const data = JSON.parse(await readFile(await (await saved).path(), 'utf8'));
  expect(data.records).toHaveLength(5);
  for (const record of data.records) expect(record).not.toHaveProperty('isolatedDraft');
  await page.locator('.studio-bar').getByRole('button', { name: '关闭', exact: true }).click();
  await expect(jumps.nth(isMobile ? 0 : 1)).toBeFocused();
  expect(requests).toBe(5);
});

test('similar library titles keep their original document IDs, suffixes and return focus across swaps', async ({
  page,
  isMobile,
}) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
  const prefix = 'Experiment comparison for long-form documents ' + 'chapter-'.repeat(11);
  const source = (suffix: string, reading: string) =>
    fixture(prefix + suffix, [
      [
        'Abstract',
        'Model B latency was ' + reading + ' ms.',
        'The number was measured across thirty independent repetitions.',
      ],
    ]);
  await button(page, '文献与版本').click();
  await page
    .getByLabel('上传本地 PDF')
    .setInputFiles([source('Baseline-281', '1234.12345'), source('Revised-326', '3456.12345')]);
  const compare = button(page, '查看详细差异');
  await expect(compare).toBeVisible();
  const names = page.locator('.version-identity summary bdi');
  const original = await names.allTextContents();
  expect(original).toHaveLength(2);
  expect(original[0]).toMatch(/^#[a-f0-9]{8,} · .*Baseline-281$/);
  expect(original[1]).toMatch(/^#[a-f0-9]{8,} · .*Revised-326$/);
  expect(original[0]!.slice(0, 9)).not.toBe(original[1]!.slice(0, 9));
  await compare.press('Enter');
  const a = page.getByLabel(/基准版本/),
    b = page.getByLabel(/目标版本/);
  await expect(a).toBeFocused();
  await expect(a).toBeInViewport({ ratio: 1 });
  await expect(a.locator('option:checked')).toContainText(original[0]!);
  await expect(b.locator('option:checked')).toContainText(original[1]!);
  const idA = await a.inputValue(),
    idB = await b.inputValue();
  expect(idA).not.toBe(idB);
  const toggle = page.locator('.version-identity summary');
  await toggle.press('Enter');
  const full = page.locator('.version-identity p');
  await expect(full.first()).toBeVisible();
  await expect(full.first()).toContainText(original[0]!);
  await expect(full.last()).toContainText(original[1]!);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await toggle.press('Enter');
  await button(page, '交换对比版本').press('Enter');
  await expect(names).toHaveText([original[1]!, original[0]!]);
  await expect(a).toHaveValue(idB);
  await expect(b).toHaveValue(idA);
  const library = page.getByRole('button', { name: /^文献库/ });
  await library.click();
  await expect(compare).toBeFocused();
  await expect(names).toHaveText(original);
  const search = page.getByLabel('筛选文献库');
  await search.fill('Revised-326');
  const row = page.locator('.ingest-item').getByRole('button', { name: '版本对比', exact: true });
  await row.press('Enter');
  await expect(a).toBeFocused();
  await library.click();
  await expect(row).toBeFocused();
  await expect(row).toBeInViewport({ ratio: 1 });
  await expect(search).toHaveValue('Revised-326');
});
