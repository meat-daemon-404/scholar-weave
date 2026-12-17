import { test, expect, type Page } from '@playwright/test';

import { fixture } from './pdf-fixture';

test.use({ serviceWorkers: 'block' });
const action = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.beforeEach(async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 1366, height: 768 });
  await page.route('**/api/research/health', (route) =>
    route.fulfill({
      json: { ok: true, defaultLlmConfigured: true, defaultModel: 'controlled' },
    }),
  );
});

test('cover evidence stays still, opens literal sources and never calls a model', async ({
  page,
}) => {
  const calls: string[] = [];
  await page.route('**/api/research/agent/**', (route) => {
    calls.push(route.request().url());
    return route.abort();
  });
  await page.goto('/');
  const source = action(page, '查看示例原文');
  await expect(source).toBeInViewport();
  await expect(page.getByLabel('输入科研目标或问题')).toBeInViewport();
  const measure = page.locator('blockquote mark');
  const initial = await source.boundingBox();
  for (const item of ['41.8 BLEU', '28.4 BLEU', '3.5 days']) {
    await expect(measure).toHaveText(item);
    expect(Math.abs((await source.boundingBox())!.y - initial!.y)).toBeLessThan(1);
    await source.click();
    const context = page.getByRole('region', { name: '引用上下文' });
    const line = context.locator('[aria-current=location]');
    await expect(line).toBeFocused();
    await expect(line.locator('mark')).toContainText(item);
    await expect(line.locator('mark')).toBeInViewport();
    await expect(context).toContainText('示例节选');
    await action(page, '双语联动').click();
    await expect(page.locator('.parallel-translation mark')).toHaveText(
      item === '3.5 days' ? '3.5 天' : item,
    );
    // The translated number can exist in the DOM but sit below the reader's fold.
    await expect(page.locator('.parallel-source mark')).toBeInViewport({ ratio: 0.99 });
    await expect(page.locator('.parallel-translation mark')).toBeInViewport({ ratio: 0.99 });
    await page.keyboard.press('Escape');
    await expect(source).toBeFocused();
    await action(page, '下一条证据').click();
  }
  expect(calls).toEqual([]);
});

test('the cover opens inline figures and keeps the excerpt in sync in split view', async ({
  page,
  isMobile,
}) => {
  const requests: string[] = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().includes('/api/')) requests.push(req.url());
  });
  await page.goto('/');
  const quote = action(page, '查看 41.8 BLEU 的示例原句');
  await quote.click();
  const focused = page.locator('[aria-current=location] mark');
  await expect(focused).toContainText('41.8 BLEU');
  const back = action(page, '返回问答');
  await back.click();
  await expect(quote).toBeFocused();
  if (!isMobile) {
    const metric = action(page, '英译德 · 28.4 BLEU');
    await metric.click();
    await expect(metric).toHaveAttribute('aria-pressed', 'true');
    await metric.press('End');
    await expect(page.locator('blockquote mark')).toHaveText('3.5 days');
    await page.keyboard.press('ArrowLeft');
    await expect(metric).toBeFocused();
    const large = action(page, '查看 28.4 BLEU 的示例原句');
    await large.click();
    await expect(focused).toContainText('28.4 BLEU');
    await action(page, '下一条证据').click();
    await expect(focused).toContainText('3.5 days');
    await page.keyboard.press('Escape');
    await expect(action(page, '查看 3.5 days 的示例原句')).toBeFocused();
  } else {
    const title = page.getByRole('heading', { level: 1, name: /该引用哪个数/ });
    await title.dispatchEvent('touchstart', {
      touches: [{ identifier: 1, clientX: 274, clientY: 225 }],
    });
    await title.dispatchEvent('touchend', {
      changedTouches: [{ identifier: 1, clientX: 92, clientY: 241 }],
    });
    await expect(page.locator('blockquote mark')).toHaveText('28.4 BLEU');
    await action(page, '查看 28.4 BLEU 的示例原句').click();
    await expect(focused).toContainText('28.4 BLEU');
  }
  expect(requests).toEqual([]);
});

test('bilingual reading keeps the evidence, adjustable columns and chapter focus together', async ({
  page,
  isMobile,
}) => {
  await page.goto('/');
  await action(page, '查看示例原文').click();
  await action(page, '双语联动').click();
  const row = page.getByRole('article').filter({ has: page.locator('.parallel-source mark') });
  await expect(row.locator('.parallel-source mark')).toContainText('41.8 BLEU');
  await expect(row.locator('.parallel-translation mark')).toHaveText('41.8 BLEU');
  await expect(row).toContainText('示例译文');
  const separator = page.getByRole('separator', { name: '调整原文与译文宽度' });
  if (isMobile) {
    await expect(separator).toBeHidden();
    await expect(row.locator('.parallel-source mark')).toBeInViewport({ ratio: 0.99 });
    await expect(row.locator('.parallel-translation mark')).toBeInViewport({ ratio: 0.99 });
    await row.getByRole('button', { name: /查看译文/ }).click();
    await expect(row.locator('.parallel-translation')).toBeFocused();
    await expect(row.locator('.parallel-translation mark')).toBeInViewport({ ratio: 0.99 });
    await row.getByRole('button', { name: /回到原文/ }).click();
    await expect(row).toBeFocused();
    await expect(row.locator('.parallel-source mark')).toBeInViewport({ ratio: 0.99 });
    await page.getByLabel('定位章节').selectOption({ label: '5 Training · 节选 4' });
  } else {
    await action(page, '全宽展开').click();
    await expect(separator).toHaveAttribute('aria-valuenow', '50');
    const box = (await separator.boundingBox())!;
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 75, y, { steps: 8 });
    await page.mouse.up();
    const moved = Number(await separator.getAttribute('aria-valuenow'));
    expect(moved).toBeGreaterThan(50);
    await separator.press('ArrowLeft');
    await expect(separator).toHaveAttribute('aria-valuenow', String(moved - 2));
    await separator.dblclick();
    await expect(separator).toHaveAttribute('aria-valuenow', '50');
    await page
      .getByRole('button', { name: /5 Training/ })
      .first()
      .click();
  }
  const chapter = page.locator('.reading-heading').filter({ hasText: '5 Training' });
  await expect(chapter).toBeFocused();
  await expect(chapter).toBeInViewport();
  await expect(action(page, '双语联动')).toBeInViewport();
});

test('compact bilingual evidence allows free scrolling and keyboard return', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await action(page, '查看示例原文').click();
  await action(page, '双语联动').press('Enter');
  const row = page.getByRole('article').filter({ has: page.locator('.parallel-source mark') });
  await expect(row).toBeFocused();
  await expect(row.locator('.parallel-source mark')).toBeInViewport({ ratio: 0.99 });
  await expect(row.locator('.parallel-translation mark')).toBeInViewport({ ratio: 0.99 });
  const strip = page.locator('.parallel-scroll');
  const requested = await strip.evaluate((el) => {
    el.scrollTop -= el.clientHeight;
    return el.scrollTop;
  });
  await expect(row.locator('.parallel-translation mark')).not.toBeInViewport();
  expect(await strip.evaluate((el) => el.scrollTop)).toBeCloseTo(requested, 0);
  await row.getByRole('button', { name: /查看译文/ }).press('Enter');
  await expect(row.locator('.parallel-translation')).toBeFocused();
  await expect(row.locator('.parallel-translation mark')).toBeInViewport({ ratio: 0.99 });
  await row.getByRole('button', { name: /回到原文/ }).press('Enter');
  await expect(row).toBeFocused();
  await expect(row.locator('.parallel-source mark')).toBeInViewport({ ratio: 0.99 });
  await page.getByLabel('定位章节').selectOption({ label: '5 Training · 节选 4' });
  await expect(page.locator('.reading-heading').filter({ hasText: '5 Training' })).toBeFocused();
  await expect(action(page, '双语联动')).toBeInViewport();
});

test('workspace and example graphs stay distinct and paths survive a trip to the reader', async ({
  page,
}) => {
  await page.goto('/');
  await action(page, '图谱').click();
  await expect(page.getByRole('heading', { name: '从文献库开始建图' })).toBeVisible();
  await expect(page.getByLabel('可滚动引用图谱')).toHaveCount(0);
  await action(page, '查看示例图谱').click();
  await expect(page.getByText('示例引用网络 · 22 篇 · 34 条引用')).toBeVisible();
  const frame = page.getByLabel('可滚动引用图谱');
  const nodes = frame.getByRole('button');
  await expect(nodes).toHaveCount(22);
  await expect(frame.locator('.net-line')).toHaveCount(34);
  await expect
    .poll(() =>
      frame.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return Array.from(el.querySelectorAll('.sw-net-label')).filter((label) => {
          const rect = label.getBoundingClientRect();
          return (
            rect.left >= box.left - 1 &&
            rect.right <= box.right + 1 &&
            rect.top >= box.top - 1 &&
            rect.bottom <= box.bottom + 1 &&
            label.scrollWidth <= label.clientWidth + 1
          );
        }).length;
      }),
    )
    .toBe(22);
  await page.getByLabel('选择路径终点文献').selectOption('mcculloch-1943');
  const path = page.locator('.sw-net-route');
  await expect(path).toContainText('路径（4 跳）');
  await expect(path.getByRole('listitem')).toHaveCount(5);
  await action(page, '按年份排列').click();
  await expect(action(page, '按年份排列')).toHaveAttribute('aria-pressed', 'true');
  await action(page, '精读').click();
  await expect(page.getByLabel('切换阅读文献')).toBeVisible();
  await action(page, '图谱').click();
  await expect(path).toBeVisible();
  await expect(page.getByLabel('选择路径终点文献')).toHaveValue('mcculloch-1943');
  await expect(action(page, '按年份排列')).toHaveAttribute('aria-pressed', 'true');
  await action(page, '引用关系布局').click();
  await action(page, '返回工作区图谱').click();
  await expect(page.getByRole('heading', { name: '从文献库开始建图' })).toBeVisible();
});

test('version filters retain the text and switching tools keeps the manuscript', async ({
  page,
}) => {
  await page.goto('/');
  await action(page, '写作与制图').click();
  await expect(page.getByLabel('图表预览')).toBeInViewport();
  await action(page, '查看英文图注').click();
  await expect(action(page, '查看中文图注')).toBeVisible();
  await action(page, '写作自查').click();
  const draft = page.getByLabel('学术草稿', { exact: true });
  await draft.fill('This manuscript is still a work in progress.');
  await action(page, '文献与版本').click();
  await action(page, '跨版本对比').click();
  const filters = page.getByRole('group', { name: '筛选段落差异' });
  await filters.getByRole('button', { name: '修订 3' }).click();
  await expect(page.locator('.version-hunk')).toHaveCount(3);
  await expect(page.locator('.version-hunk mark').first()).toBeVisible();
  await filters.getByRole('button', { name: '新增 1' }).click();
  await expect(page.locator('.version-hunk')).toHaveCount(1);
  await expect(page.locator('.version-hunk')).toContainText('Model Variations');
  await action(page, '问答').click();
  await expect(draft).toBeHidden();
  await action(page, '写作与制图').click();
  await expect(draft).toHaveValue('This manuscript is still a work in progress.');
  await action(page, '实验图表').click();
  await expect(action(page, '查看中文图注')).toBeVisible();
});

test('a textbook passage returns to the right source and keeps the selected document', async ({
  page,
}) => {
  await page.goto('/');
  await action(page, '文献与版本').click();
  await action(page, '长教材切分').click();
  const selected = page.getByLabel('选择解析文献');
  await selected.selectOption('udl-541');
  await action(page, '查看节选 1 的原文').first().click();
  const evidence = page.getByRole('region', { name: '引用上下文' });
  await expect(evidence).toContainText('Understanding Deep Learning');
  await expect(evidence).toContainText('示例节选 · 非原件');
  await expect(evidence.locator('[aria-current=location]')).toBeFocused();
  await action(page, '返回解析结果').click();
  await expect(action(page, '查看节选 1 的原文').first()).toBeFocused();
  await expect(selected).toHaveValue('udl-541');
  await action(page, '扫描件 OCR').click();
  await expect(page.getByRole('heading', { name: '请先选择 PDF 原件' })).toBeVisible();
});

test('an interactive path fits the projector, keeps actual directions and returns to the same view', async ({
  page,
  isMobile,
}) => {
  await page.goto('/');
  await action(page, '图谱').click();
  await action(page, '查看示例图谱').click();
  await action(page, '追踪路径').click();
  await action(page, '放大图谱').click();
  const zoom = page.getByLabel('缩放比例');
  const before = await zoom.innerText();
  const focus = action(page, '专注看图');
  await focus.click();
  const projection = page.getByRole('dialog', { name: '专注看图' });
  const frame = projection.getByLabel('可滚动引用图谱');
  const exit = action(page, '退出专注看图');
  await expect(exit).toBeInViewport({ ratio: 0.99 });
  await expect(frame).toBeFocused();
  await expect(frame.getByRole('button')).toHaveCount(22);
  await expect(zoom).toHaveText('100%');
  for (const [i, word] of ['Seq2Seq', 'Bengio', 'LeCun', 'McCulloch'].entries()) {
    if (i) await page.keyboard.press('ArrowRight');
    await expect(projection.getByRole('status').filter({ hasText: /第 .* 跳/ })).toContainText(
      word,
    );
    await expect(projection.locator('[data-current-link="true"]')).toHaveCount(1);
    await expect(projection.locator('[data-at-hop="true"]')).toHaveCount(2);
  }
  if (isMobile) {
    await page.setViewportSize({ width: 320, height: 640 });
    await expect(exit).toBeInViewport({ ratio: 0.99 });
    await expect(action(page, '退出路径导览')).toBeInViewport({ ratio: 0.99 });
  }
  await action(page, '查看全链').click();
  await expect(projection.locator('.net-line-path')).toHaveCount(4);
  await page.keyboard.press('Escape');
  await expect(projection).toBeHidden();
  await expect(focus).toBeFocused();
  await expect(zoom).toHaveText(before);
  await expect(page.getByLabel('选择路径终点文献')).toHaveValue('mcculloch-1943');
  await action(page, '退出路径导览').click();
  await expect(page.getByLabel('选择路径终点文献')).toHaveValue('');
});

test('the graph never submits an arXiv query just by being shown again', async ({ page }) => {
  const queries: string[] = [];
  await page.route('**/api/research/arxiv/search?*', (route) => {
    queries.push(new URL(route.request().url()).searchParams.get('q')!);
    return route.fulfill({ json: { ok: true, data: [] } });
  });
  await page.goto('/');
  await action(page, '图谱').click();
  const query = page.getByLabel('研究关键词');
  await query.fill('Sparse transformers');
  expect(queries).toEqual([]);
  await action(page, '联网检索 arXiv').click();
  await expect(page.getByText(/没有匹配结果，请尝试其他关键词/)).toBeVisible();
  await action(page, '写作与制图').click();
  await expect(page.getByLabel('图表预览')).toBeVisible();
  await action(page, '图谱').click();
  await expect(query).toHaveValue('Sparse transformers');
  await expect(page.getByText(/没有匹配结果，请尝试其他关键词/)).toBeVisible();
  expect(queries).toEqual(['Sparse transformers']);
});

test('a failed tool bundle keeps the question and the other tools available', async ({ page }) => {
  await page.route(/\/assets\/DiscoveryGraphPage-[^/]+\.js$/, (r) => r.abort('failed'));
  await page.goto('/');
  const input = page.getByLabel('输入科研目标或问题');
  await input.fill('尚未发送的问题');
  await action(page, '图谱').click();
  const notice = page.getByRole('alert');
  await expect(notice).toContainText('加载失败');
  await action(page, '返回问答').click();
  await expect(input).toHaveValue('尚未发送的问题');
  await action(page, '精读').click();
  await expect(page.getByLabel('切换阅读文献')).toBeVisible();
});

type TestWindow = Window & { pushChunk?: (chunk: unknown) => void };
test('tool events stay visible and isolated or stopped drafts stay out of the answer', async ({
  page,
}) => {
  // A deterministic local stream lets the UI be observed between individual events.
  await page.addInitScript(() => {
    const original = window.fetch;
    window.fetch = (input, init) => {
      if (!String(input).includes('/api/research/agent/stream')) return original(input, init);
      const stream = new ReadableStream({
        start(controller) {
          (window as TestWindow).pushChunk = (chunk) => {
            const line = chunk === '[DONE]' ? '[DONE]' : JSON.stringify(chunk);
            controller.enqueue(new TextEncoder().encode('data: ' + line + '\n\n'));
            if (chunk === '[DONE]') controller.close();
          };
          init?.signal?.addEventListener('abort', () =>
            controller.error(new DOMException('Stopped', 'AbortError')),
          );
        },
      });
      return Promise.resolve(
        new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }),
      );
    };
  });
  const chunk = (value: unknown) =>
    page.evaluate((v) => (window as TestWindow).pushChunk!(v), value);
  const input = page.getByLabel('输入科研目标或问题');
  await page.goto('/');
  await expect(page.getByText('controlled', { exact: true }).first()).toBeAttached();
  await input.fill('Transformer 在 WMT 2014 上的 BLEU 得分是多少？');
  await action(page, '发送').click();
  await page.waitForFunction(() => !!(window as TestWindow).pushChunk);
  await chunk({ tool_event: { name: 'read_source_page', args: { page: 4 }, status: 'running' } });
  await expect(page.getByText('正在读取原文页', { exact: true })).toBeVisible();
  await chunk({
    tool_event: {
      name: 'read_source_page',
      status: 'done',
      observation: 'Read page 4',
      ids: [1, 2],
    },
  });
  await page
    .getByRole('button', { name: /步溯源轨迹/ })
    .first()
    .click();
  await expect(page.getByLabel('本轮溯源轨迹')).toContainText('read_source_page');
  await chunk({ delta: 'Unfounded assertion 5000 [E14]' });
  await expect(page.locator('.answer-status').last()).toContainText('待核对');
  await chunk('[DONE]');
  await expect(page.locator('.answer-status').last()).toContainText('草稿已隔离');
  await expect(page.getByText(/Unfounded assertion/)).toHaveCount(0);
  await expect(action(page, '复制回答')).toHaveCount(0);
  await action(page, '查看本轮审计').click();
  await expect(page.getByText('未核实草稿 · 仅供审计')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    delete (window as TestWindow).pushChunk;
  });
  await input.fill('Transformer WMT BLEU');
  await action(page, '发送').click();
  await page.waitForFunction(() => !!(window as TestWindow).pushChunk);
  await chunk({ delta: 'Unfinished claim 1111 [E10]' });
  await action(page, '停止生成').click();
  await expect(page.locator('.answer-status').last()).toContainText('已停止 · 未核验');
  await expect(page.getByText(/Unfinished claim/)).toHaveCount(0);
  await expect(action(page, '复制回答')).toHaveCount(0);
});

test('tool outcomes stay distinct from draft status and trace links return to the original page', async ({
  page,
  isMobile,
}) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
  let requests = 0;
  const events = [
    { tool_event: { name: 'read_source_page', args: { page: 1 }, status: 'running' } },
    {
      tool_event: {
        name: 'read_source_page',
        status: 'done',
        ids: [1],
        observation: 'Read first page',
      },
    },
    { tool_event: { name: 'search_arxiv_live', status: 'running' } },
    {
      tool_event: {
        name: 'search_arxiv_live',
        status: 'error',
        observation: 'Cannot retrieve records',
      },
    },
    { delta: 'Alpine produced 42 fruits, Coast produced 76 fruits.' },
  ];
  await page.route('**/api/research/agent/stream', (r) => {
    requests++;
    return r.fulfill({
      contentType: 'text/event-stream',
      body:
        events.map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join('') +
        'data: [DONE]\n\n',
    });
  });
  await page.goto('/');
  await expect(page.locator('.model-select')).toContainText('controlled');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture('Field Record', [
        [
          'Harvest Measurements',
          'OrchidDelta trial. Trees produced 76 fruits in group Alpine and 42 fruits in group',
          'Coast. Weather conditions were recorded separately.',
        ],
      ]),
    );
  await expect(page.locator('.scan-launch[data-demo=false]')).toBeVisible();
  await page.getByLabel('输入科研目标或问题').fill('OrchidDelta Alpine fruits');
  await action(page, '发送').click();
  const turn = page.locator('.research-turn').last();
  await expect(turn.locator('.answer-status')).toContainText('草稿已隔离');
  const counts = turn.locator('.trace-counts');
  await expect(counts).toContainText('调用 2 次工具');
  await expect(counts).toContainText('返回 1');
  await expect(counts).toContainText('失败 1');
  const toggle = turn.getByRole('button', { name: /步溯源轨迹/ });
  await toggle.click();
  const trace = page.getByLabel('本轮溯源轨迹');
  const failure = trace.locator('li').filter({ hasText: 'search_arxiv_live' }).last();
  await expect(failure).toContainText('失败');
  const evidence = trace.getByRole('button', { name: /打开证据 E1 · 工具返回 · 原件第 1 页/ });
  await expect(toggle).toBeInViewport({ ratio: 0.98 });
  await expect(evidence).toBeInViewport({ ratio: 0.98 });
  await expect(failure.locator('.trace-status')).toBeInViewport({ ratio: 0.98 });
  await expect(trace).not.toContainText('Cannot retrieve records');
  await expect(trace).not.toContainText('Alpine produced 42 fruits');
  await expect(trace.locator('details')).toHaveCount(0);
  expect(
    await trace
      .locator('li')
      .evaluateAll((items) => items.every((el) => el.scrollWidth <= el.clientWidth)),
  ).toBe(true);
  await evidence.click();
  await expect(page.locator('[aria-current=location]').first()).toContainText(
    'Trees produced 76 fruits',
  );
  await action(page, '返回问答').click();
  await expect(evidence).toBeFocused();
  await evidence.press('Escape');
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(requests).toBe(1);
});
