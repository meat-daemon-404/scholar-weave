import { expect, test, type Page } from '@playwright/test';
import { fixture } from './pdf-fixture';

test.use({ serviceWorkers: 'block' });
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
test.beforeEach(async ({ page }) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
  );
});
test('inspect a local example without agent calls, PDF imports or draft loss', async ({ page }) => {
  const calls: string[] = [];
  await page.route('**/api/research/{agent,arxiv}/**', (r) => {
    calls.push(r.request().url());
    return r.abort();
  });
  await page.goto('/');
  await expect(page.getByText('controlled', { exact: true }).first()).toBeAttached();
  const question = page.getByLabel('输入科研目标或问题');
  await question.fill('保留我正在编辑的问题');
  const launch = page.getByRole('button', { name: /论文矛盾检测/ });
  await expect(launch).toBeInViewport();
  await launch.click();
  const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
  await expect(panel).toContainText('示例摘录 · 非原件');
  await expect(panel).toContainText('相差 0.8 BLEU');
  await expect(panel.getByRole('button', { name: /载入原件并定位/ })).toHaveCount(3);
  await expect(panel.getByText('引用到草稿')).toHaveCount(0);
  await expect(question).toHaveValue('保留我正在编辑的问题');
  expect(calls).toEqual([]);
});
test('distinguish a missing premise from the training hardware with an actual source', async ({
  page,
}) => {
  await page.route('**/api/research/agent/**', (r) => r.abort());
  await page.goto('/');
  await page.getByRole('button', { name: /核验结论/ }).click();
  const panel = page.locator('.quick-readout');
  await expect(panel).toContainText('当前证据未支持 512 TPU');
  await panel.getByRole('button', { name: /8 P100 GPUs/ }).click();
  await expect(page.locator('[aria-current=location] mark').first()).toContainText('8 P100 GPUs');
});
test('native measurements show up before the stream returns, preserve evidence and a single bibliography', async ({
  page,
}) => {
  const pdf = fixture('Model Comparison', [
    ['Experimental Models', 'Abstract', 'Model A accuracy is 94%.'],
    ['3.2 Results', 'Model A accuracy is 90%.', 'Model B accuracy is 88%.'],
  ]);
  let finish!: () => void;
  const gate = new Promise<void>((r) => {
    finish = r;
  });
  await page.route('**/api/research/agent/stream', async (r) => {
    await gate;
    await r.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"delta":"Unfounded statement 99% [E1]"}\n\ndata: [DONE]\n\n',
    });
  });
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(pdf);
  const launch = page.getByRole('button', { name: /论文矛盾检测/ });
  await expect(launch).toContainText('94%');
  await click(page, '写作与制图');
  await click(page, '写作自查');
  const draft = page.getByLabel('学术草稿', { exact: true });
  await draft.fill('我的原始段落 [3]\n\n## 参考文献\n[3] Earlier work');
  await click(page, '问答');
  await page.getByLabel('输入科研目标或问题').fill('Model A accuracy 是否一致？');
  await click(page, '发送');
  const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
  try {
    await expect(panel).toContainText('相差 4 个百分点');
    await expect(panel).not.toContainText('88%');
    await expect(page.getByRole('button', { name: '停止生成' })).toBeVisible();
  } finally {
    finish();
  }
  await expect(page.locator('.answer-status')).toContainText('草稿已隔离');
  await expect(page.locator('.research-turn')).not.toContainText('Unfounded');
  const link = panel.getByRole('button', { name: /定位.*90%/ });
  await link.click();
  await expect(page.locator('[aria-current=location] mark').first()).toContainText('90');
  await click(page, '返回问答');
  await expect(link).toBeFocused();
  await panel.getByLabel('个人复核意见').selectOption({ label: '保留分歧' });
  await click(page, '引用到草稿');
  await expect(draft).toHaveValue(
    /我的原始段落 \[3\][\s\S]*94%[\s\S]*90%[\s\S]*保留分歧 \[4\][\s\S]*\[3\] Earlier work[\s\S]*\[4\] Model Comparison/,
  );
  const original = await draft.inputValue();
  await click(page, '问答');
  await click(page, '引用到草稿');
  await expect(draft).toHaveValue(original);
  await click(page, '实验图表');
  await click(page, '插入草稿');
  await expect(draft).toHaveValue(/sw-figure-1\.svg[\s\S]*演示数据[\s\S]*## 参考文献/);
  const save = page.waitForEvent('download');
  await click(page, '下载草稿');
  const data = await (await (await save).createReadStream()).toArray();
  const md = Buffer.concat(data).toString('utf8');
  expect(md).toContain('data:image/svg+xml');
  expect(md.match(/## 参考文献/g)).toHaveLength(1);
});

test('a small screen can inspect scope and all three sample records without scrolling', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 360, height: 740 } : { width: 1280, height: 720 });
  await page.goto('/');
  const start = page.getByRole('button', { name: /核对三处原文/ });
  await expect(start).toBeInViewport({ ratio: 0.99 });
  const upload = page.getByRole('button', { name: '导入我的论文' });
  if (isMobile) {
    await page.setViewportSize({ width: 320, height: 640 });
    await expect(upload).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 360, height: 740 });
  }
  await expect(upload).toBeInViewport({ ratio: 1 });
  await start.press('Enter');
  const result = page.getByRole('region', { name: '论文内部矛盾检测' });
  const scope = result.getByRole('button', { name: /检测范围/ });
  await expect(scope).toBeInViewport({ ratio: 1 });
  await expect(result.getByRole('button', { name: /载入原件并定位/ }).last()).toBeInViewport({
    ratio: 1,
  });
  await expect(result.getByRole('button', { name: '载入原件核对' })).toBeInViewport({ ratio: 1 });
  await expect(result.getByText('型号推定')).toBeVisible();
  await scope.click();
  await expect(result).toContainText('摘要未注明型号');
  await scope.click();
  await expect(scope).toHaveAttribute('aria-expanded', 'false');
});

test('an uploaded document with no matched pair leaves the source accessible', async ({ page }) => {
  await page.goto('/');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入我的论文' }).click();
  await (
    await chooser
  ).setFiles(
    fixture('One measurement', [['A short paper', 'Abstract', 'Model A accuracy is 95%.']]),
  );
  await expect(page.getByText(/已入库「/).first()).toBeAttached();
  await expect(page.getByRole('button', { name: /论文矛盾检测/ })).toContainText('1 处读数未配对');
  await page.getByRole('button', { name: /论文矛盾检测/ }).click();
  const region = page.getByRole('region', { name: '论文内部矛盾检测' });
  await expect(region).toContainText('已检查 1 / 1 页');
  await expect(region).toContainText('无法判断是否一致');
  const open = region.getByRole('button', { name: '打开原件' });
  await open.click();
  await expect(page.getByText('Model A accuracy is 95%.').first()).toBeVisible();
  await click(page, '返回问答');
  await expect(open).toBeFocused();
});

test('a long PDF name keeps the first check, composer and disclosure available', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 640 } : { width: 1366, height: 768 });
  const calls: string[] = [];
  await page.route('**/api/research/{agent,arxiv,models}/**', (r) => {
    calls.push(r.request().method());
    return r.abort();
  });
  await page.goto('/');
  const filename =
    '可解释性研究_跨语言文档检索与多阶段证据验证_Interpretable_Evidence_Alignment_and_Contradiction_Detection_in_Long_Documents_2026';
  const picking = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入我的论文' }).press('Enter');
  await (
    await picking
  ).setFiles(
    fixture(filename, [
      ['Comparison', 'Abstract', 'Model B accuracy was 84%.'],
      ['Results', 'Model B accuracy was 87%.'],
    ]),
  );
  const launch = page.getByRole('button', { name: /论文矛盾检测/ });
  await expect(launch).toBeFocused();
  await expect(launch).toContainText('84%');
  await expect(launch).toContainText('87%');
  await expect(page.getByRole('heading', { name: filename })).toBeVisible();
  const receipt = page.getByRole('button', { name: /已入库「/ });
  await expect(receipt).toHaveAttribute('aria-expanded', 'false');
  for (const item of [
    launch,
    receipt,
    page.getByLabel('输入科研目标或问题'),
    page.locator('.composer-note'),
  ])
    await expect(item).toBeInViewport({ ratio: 1 });
  await receipt.press('Enter');
  await expect(receipt).toHaveAttribute('aria-expanded', 'true');
  await expect(receipt).toContainText(filename);
  await expect(receipt.locator('span')).toHaveCSS('white-space', 'normal');
  await receipt.press('Enter');
  await launch.press('Enter');
  const report = page.getByRole('region', { name: '论文内部矛盾检测' });
  await expect(report).toBeFocused();
  await expect(report).toContainText('已检查 2 / 2 页');
  await expect(report).not.toContainText('示例摘录');
  await expect(receipt).toHaveCount(0);
  expect(calls).toEqual([]);
});

test('retain full precision and move between evidence and review tools on a short phone', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 640 } : { width: 390, height: 720 });
  const name =
    '文献复核_Interpretable_Evidence_Alignment_and_Contradiction_Detection_in_Long_Documents_2026';
  const requests: string[] = [];
  await page.route('**/api/research/{agent,arxiv,models}/**', (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await page.goto('/');
  const picker = page.waitForEvent('filechooser');
  await click(page, '导入我的论文');
  await (
    await picker
  ).setFiles(
    fixture(name, [
      [
        'Measurements',
        'Abstract',
        'Model B accuracy was 84.12345%.',
        'Model B latency was 1234.567 ms.',
      ],
      ['Results', 'Model B accuracy was 87.98765%.', 'Model B latency was 2345.123 ms.'],
    ]),
  );
  const launch = page.getByRole('button', { name: /论文矛盾检测/ });
  await expect(launch.locator('.scan-pair b')).toHaveText(['84.12345%', '87.98765%']);
  const onOneLine = (el: Element) => {
    const range = document.createRange();
    range.selectNodeContents(el.firstChild!);
    const rows = range.getClientRects();
    const unit = el.querySelector('small')?.getBoundingClientRect();
    return (
      rows.length === 1 && (!unit || (rows[0]!.top < unit.bottom && unit.top < rows[0]!.bottom))
    );
  };
  for (const figure of await launch.locator('.scan-pair b').all())
    expect(await figure.evaluate(onOneLine)).toBe(true);
  await launch.click();
  const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
  const title = panel.getByRole('button', { name: '文献标题：' + name });
  await title.press('Enter');
  await expect(title).toHaveAttribute('aria-expanded', 'true');
  await expect(title).toHaveText(name);
  await title.press('Enter');
  for (const [index, values] of [
    ['84.12345%', '87.98765%'],
    ['1234.567ms', '2345.123ms'],
  ].entries()) {
    await panel.getByLabel('跳至指定对照组').selectOption({ index });
    const figures = panel.locator('.cons-grid strong');
    await expect(figures).toHaveText(values);
    for (const figure of await figures.all()) {
      await expect(figure).toBeInViewport({ ratio: 1 });
      expect(await figure.evaluate(onOneLine)).toBe(true);
    }
  }
  const jump = panel.getByRole('button', { name: '跳到复核工具' });
  await jump.press('Enter');
  const tools = panel.getByRole('group', { name: '复核工具' });
  await expect(tools).toBeFocused();
  await expect(tools).toBeInViewport({ ratio: 0.99 });
  await tools.getByRole('button', { name: '引用到草稿' }).click({ trial: true });
  await page.keyboard.press('Escape');
  await expect(jump).toBeFocused();
  await expect(jump).toBeInViewport({ ratio: 1 });
  await expect(panel.getByLabel('跳至指定对照组')).toHaveValue('1');
  expect(requests).toEqual([]);
});

test('a deep original-page citation keeps its measured unit and returns to the selected group', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 640 } : { width: 1366, height: 768 });
  const body = Array.from(
    { length: 24 },
    (_, i) =>
      'The recorded experimental setup for this study is described here ' +
      String.fromCharCode(65 + i) +
      '.',
  );
  const requests: string[] = [];
  await page.route('**/api/research/{agent,arxiv,models}/**', (r) => {
    requests.push(r.request().method());
    return r.abort();
  });
  await page.goto('/');
  const picking = page.waitForEvent('filechooser');
  await click(page, '导入我的论文');
  await (
    await picking
  ).setFiles(
    fixture('Analysis of measured latency', [
      [
        'Measurements',
        'Abstract',
        'Model B accuracy was 84.12345%.',
        'Model B latency was 1234.567 ms.',
      ],
      [
        'Results',
        ...body,
        'Model B accuracy was 87.98765%.',
        'Model B latency was 2345.123 ms.',
        ...body.slice(0, 4),
      ],
    ]),
  );
  await page.getByRole('button', { name: /论文矛盾检测/ }).click();
  const report = page.getByRole('region', { name: '论文内部矛盾检测' });
  const selector = report.getByLabel('跳至指定对照组');
  await selector.selectOption({ index: 1 });
  const includeFirst = report.getByRole('checkbox').first();
  await includeFirst.press('Space');
  await expect(includeFirst).not.toBeChecked();
  const card = report.getByRole('button', { name: /定位.*2345.123ms/ });
  await card.press('Enter');
  const line = page.locator('.reader-line[aria-current=location]');
  await expect(line).toBeFocused();
  await expect(line).toContainText('Model B latency was 2345.123 ms.');
  await expect(line.locator('mark')).toHaveText('2345.123');
  const measure = line.locator('.reader-measure');
  await expect(measure).toHaveText('2345.123 ms');
  const checkPosition = async () => {
    await expect(measure).toBeInViewport({ ratio: 1 });
    await expect
      .poll(() =>
        measure.evaluate((el) => {
          const b = el.getBoundingClientRect();
          return (
            b.height <= parseFloat(getComputedStyle(el).lineHeight) + 1 &&
            el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))
          );
        }),
      )
      .toBe(true);
  };
  await checkPosition();
  await expect(page.locator('.reader-position')).toContainText('第 2 页 · 第 27 行');
  await page.keyboard.press('Tab');
  await expect(line.getByRole('button')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: '在原页定位第 26 行' })).toBeFocused();
  await expect(line.locator('mark')).toHaveText('2345.123');
  await expect(page.locator('.reader-position')).toContainText('第 2 页 · 第 27 行');
  await page.keyboard.press('ArrowDown');
  await expect(line.getByRole('button')).toBeFocused();
  if (isMobile) {
    await expect(page.locator('.reader-location')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.reader-scan')).toBeInViewport({ ratio: 1 });
  } else {
    await click(page, '全宽展开');
    await checkPosition();
    await click(page, '还原分栏');
    await checkPosition();
  }
  await page.keyboard.press('Escape');
  await expect(card).toBeFocused();
  await expect(card).toBeInViewport({ ratio: 0.99 });
  await expect(selector).toHaveValue('1');
  await expect(includeFirst).not.toBeChecked();
  expect(requests).toEqual([]);
});

test('repair a missing local original at its citation only with the matching PDF', async ({
  page,
  isMobile,
}) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
  const requests: string[] = [];
  await page.route('**/api/research/{agent,arxiv,models}/**', (r) => {
    requests.push(r.request().method());
    return r.abort();
  });
  await page.goto('/');
  const make = (accuracy: string) =>
    fixture('Same file', [
      ['Measurements', 'Abstract', 'Model B accuracy was 84.12345%.'],
      [
        'Results',
        ...Array.from(
          { length: 24 },
          (_, i) =>
            'The experimental setup was recorded in section ' + String.fromCharCode(65 + i) + '.',
        ),
        'Model B accuracy was ' + accuracy + '%.',
        ...Array.from(
          { length: 4 },
          (_, i) => 'A discussion is included in appendix ' + String.fromCharCode(65 + i) + '.',
        ),
      ],
    ]);
  const original = make('87.98765');
  await page.locator('input[type=file]').first().setInputFiles(original);
  await page.getByRole('button', { name: /论文矛盾检测/ }).click();
  const card = page.getByRole('button', { name: /定位.*87.98765/ });
  await expect(card).toBeVisible();
  // Simulate a lost blob in this test's empty browser context. Keep metadata
  // and the indexed text, as after a partial browser storage recovery.
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('scholar_weave_pdfs_v1');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('binaries', 'readwrite');
        const store = tx.objectStore('binaries');
        const keys = store.getAllKeys();
        keys.onsuccess = () => {
          if (keys.result.length !== 1) tx.abort();
          else store.delete(keys.result[0]!);
        };
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error('Expected one test PDF'));
      });
    } finally {
      db.close();
    }
  });
  await card.press('Enter');
  const recovery = page.locator('.pdf-recovery');
  const line = page.locator('.reader-line[aria-current=location]');
  const restore = recovery.getByRole('button', { name: '补回原件' });
  await expect(restore).toBeInViewport({ ratio: 1 });
  await expect(line.locator('mark')).toHaveText('87.98765');
  await expect(line.locator('mark')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.pdf-window,.reader-zoom,.reader-line button')).toHaveCount(0);
  await recovery.getByRole('button', { name: '重试' }).click();
  await expect(restore).toBeVisible();
  const pick = async (file: typeof original) => {
    const choosing = page.waitForEvent('filechooser');
    await restore.press('Enter');
    await (await choosing).setFiles(file);
  };
  await pick(make('97.98765'));
  await expect(recovery).toContainText('文件与原件不一致');
  await expect(restore).toBeFocused();
  await expect(line.locator('mark')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.pdf-window')).toHaveCount(0);
  await expect(line.locator('mark')).toHaveText('87.98765');
  await pick({ ...original, name: 'renamed.pdf' });
  await expect(page.locator('.pdf-window .pdf-line-mark')).toBeVisible();
  await expect(page.getByRole('region', { name: /PDF 原件第 2 页/ })).toBeVisible();
  await expect(recovery).toHaveCount(0);
  await expect(line).toBeFocused();
  await expect(line.locator('mark')).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(card).toBeFocused();
  await card.press('Enter');
  await expect(page.locator('.pdf-window .pdf-line-mark')).toBeVisible();
  expect(requests).toEqual([]);
});

test('show the first differing reading with its source page before opening the report', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 820, height: 1180 });
  await page.goto('/');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture('Accuracy', [
        ['Measurements', 'Abstract', 'Model B accuracy was 84.12345%.'],
        ['Evaluation', 'Model B accuracy was 84.12345%.'],
        ['Results', 'Model B accuracy was 87.98765%.'],
      ]),
    );
  const launch = page.getByRole('button', { name: /论文矛盾检测/ });
  await expect(launch.locator('.scan-label')).toBeVisible();
  await expect(launch.locator('.scan-label')).toContainText('准确率');
  await expect(launch.locator('small')).toHaveText(['第 1 页', '第 3 页']);
  const readings = launch.locator('.scan-pair b');
  await expect(readings).toHaveText(['84.12345%', '87.98765%']);
  for (const reading of await readings.all()) {
    await expect(reading).toBeInViewport({ ratio: 1 });
    expect(
      await reading.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length;
      }),
    ).toBe(1);
  }
  await launch.click();
  const report = page.getByRole('region', { name: '论文内部矛盾检测' });
  await expect(report.locator('.cons-grid strong')).toHaveText([
    '84.12345%',
    '84.12345%',
    '87.98765%',
  ]);
});

for (const [name, first, second, preview, detail] of [
  [
    'No measurements',
    'A novel architecture.',
    'It consists of stacked blocks.',
    '未找到可比读数',
    '无法判断是否一致',
  ],
  [
    'Equal pair',
    'Model Y accuracy was 90%.',
    'The final Model Y accuracy was 90%.',
    '1 组可比数值相同',
    '所列位置的数值相同',
  ],
  [
    'Distinct models',
    'Model A accuracy was 75%.',
    'Model B accuracy was 81%.',
    '实验对象未对齐',
    '实验对象未对齐',
  ],
] as const) {
  test(
    'inspection preview distinguishes coverage from agreement: ' + name,
    async ({ page, isMobile }) => {
      await page.setViewportSize(
        isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 },
      );
      await page.goto('/');
      await page
        .locator('input[type=file]')
        .first()
        .setInputFiles(
          fixture(name, [
            ['Abstract', first],
            ['3. Results', second],
          ]),
        );
      const entry = page.getByRole('button', { name: /论文矛盾检测/ });
      await expect(entry.getByText(preview, { exact: true })).toBeVisible();
      await expect(entry).toBeInViewport({ ratio: 1 });
      if (!isMobile) await expect(entry.getByText('已查 2 / 2 页')).toBeVisible();
      await expect(entry).not.toContainText('≠');
      await entry.press('Enter');
      const report = page.getByRole('region', { name: '论文内部矛盾检测' });
      await expect(report).toContainText(detail);
      await expect(report.getByRole('button', { name: '手动对照原文' })).toBeVisible();
    },
  );
}
