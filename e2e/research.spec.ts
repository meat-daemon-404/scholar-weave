import { test, expect, type Page } from '@playwright/test';

// Tiny plain-text PDFs built in memory keep these browser tests independent of
// paid model accounts, external document hosts and shared browser state.
function fixture(name: string, pages: string[][]) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' +
      pages.length +
      ' /Kids [' +
      pages.map((_, i) => 4 + 2 * i + ' 0 R').join(' ') +
      '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const lines of pages) {
    const content =
      'BT /F1 12 Tf 44 730 Td ' +
      lines.map((line) => '(' + line + ') Tj 0 -22 Td').join('\n') +
      ' ET';
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ' +
        (objects.length + 2) +
        ' 0 R >>',
    );
    objects.push('<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream');
  }
  let pdf = '%PDF-1.4\n';
  const entries = objects.map((value, i) => {
    const offset = pdf.length;
    pdf += i + 1 + ' 0 obj\n' + value + '\nendobj\n';
    return String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  const start = pdf.length;
  pdf +=
    'xref\n0 ' +
    (objects.length + 1) +
    '\n0000000000 65535 f \n' +
    entries.join('') +
    'trailer\n<< /Size ' +
    (objects.length + 1) +
    ' /Root 1 0 R >>\nstartxref\n' +
    start +
    '\n%%EOF';
  return { name: name + '.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf) };
}
const harvest = fixture('Field Record', [
  [
    'Harvest Measurements',
    'OrchidDelta trial. Trees produced 76 fruits in group Alpine and 42 fruits in group',
    'Coast. Weather conditions were recorded separately.',
  ],
]);
async function library(page: Page) {
  const dialog = page.getByRole('dialog');
  if ((page.viewportSize()?.width ?? 1200) < 1024) {
    if (!(await dialog.isVisible()))
      await page.getByRole('button', { name: /^打开文献源/ }).click();
    return dialog;
  }
  return page.getByLabel('文献源侧栏');
}
async function closeLibrary(page: Page) {
  const dialog = page.getByRole('dialog');
  if (await dialog.isVisible())
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
}
async function upload(page: Page, file: ReturnType<typeof fixture>) {
  const rail = await library(page);
  await rail.locator('input[type=file]').first().setInputFiles(file);
  await expect(rail.getByText(file.name.slice(0, -4), { exact: true }).first()).toBeVisible();
}
async function query(page: Page, question: string) {
  await closeLibrary(page);
  await page.getByLabel('输入科研目标或问题').fill(question);
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect(page.getByRole('button', { name: '停止生成' })).toHaveCount(0);
}

async function fitsScreen(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBeTruthy();
}

test('an aborted PDF commit releases upload and send without losing the draft or library', async ({
  page,
}) => {
  await page.goto('/');
  const draft = page.getByLabel('输入科研目标或问题');
  await draft.fill('先保留这个问题。');
  await upload(page, harvest);
  const rail = await library(page);
  const next = fixture('Second source', [['A separate study with a new independent result.']]);
  // A quota failure can abort the transaction after every put has succeeded.
  // Abort this one commit only; no browser-specific storage quota is required.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (this.name === 'binaries') {
        IDBObjectStore.prototype.put = put;
        request.addEventListener('success', () => this.transaction.abort());
      }
      return request;
    };
  });
  await rail.locator('input[type=file]').first().setInputFiles(next);
  await expect(rail.getByRole('status')).toContainText('Second source.pdf 导入失败：无法保存文献');
  await expect(rail.getByTitle('精读 · Field Record')).toBeVisible();
  await expect(rail.getByTitle('精读 · Second source')).toHaveCount(0);
  await closeLibrary(page);
  await expect(draft).toHaveValue('先保留这个问题。');
  await expect(page.getByRole('button', { name: '发送', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: '上传 PDF 或 CSV' })).toBeEnabled();
  await upload(page, next);
  await page.reload();
  const restored = await library(page);
  await expect(restored.getByTitle('精读 · Field Record')).toBeVisible();
  await expect(restored.getByTitle('精读 · Second source')).toBeVisible();
});

test('a likely match opens both sources directly and exposes one changed number', async ({
  page,
  isMobile,
}) => {
  if (!isMobile) await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await upload(page, harvest);
  await upload(
    page,
    fixture('Updated Record', [
      [
        'Harvest Measurements',
        'OrchidDelta trial. Trees produced 79 fruits in group Alpine and 42 fruits in group',
        'Coast. Weather conditions were recorded separately.',
      ],
    ]),
  );
  if (isMobile) {
    await closeLibrary(page);
    await page.getByRole('button', { name: '发现相似文献，查看对比' }).click();
  } else {
    await page.getByRole('button', { name: '查看差异' }).click();
  }
  await expect(page.getByRole('heading', { name: '疑似重复文献' })).toBeVisible();
  await expect(page.getByLabel(/基准版本/).locator('option:checked')).toContainText('Field Record');
  await expect(page.getByLabel(/目标版本/).locator('option:checked')).toContainText(
    'Updated Record',
  );
  await page.getByRole('button', { name: '修订 1' }).click();
  await expect(page.locator('.version-hunk mark')).toHaveText(['6', '9']);
  const search = page.getByRole('searchbox', { name: '搜索对比段落' });
  await search.fill('79 FRUITS');
  await expect(page.locator('.version-hit')).toHaveText('79 fruits');
  await expect(page.locator('.version-hit mark')).toHaveText('9');
  await search.fill('no matching passage');
  await expect(page.getByText('当前筛选下没有匹配段落', { exact: false })).toBeVisible();
  await search.fill('fruits');
  await fitsScreen(page);
  for (const [side, name, value] of [
    ['A', 'Field Record', '76 fruits'],
    ['B', 'Updated Record', '79 fruits'],
  ]) {
    const source = page.getByRole('button', { name: '查看版本 ' + side + ' 的第 1 页' });
    await source.click();
    const context = page.getByRole('region', { name: '引用上下文' });
    await expect(context).toContainText(name!);
    await expect(context.locator('[aria-current=location]')).toContainText(value!);
    const original = context.getByRole('region', { name: /PDF 原件第 1 页，.*高亮/ });
    await expect(original).toBeInViewport();
    const reflected = original.locator('.pdf-line-mark');
    await expect(reflected).toBeInViewport({ ratio: 0.98 });
    // The fixture starts at y=730 with a 22 point leading and a 12 pt font.
    const position = await reflected.evaluate((el) => {
      const mark = el.getBoundingClientRect();
      const sheet = el.parentElement!.getBoundingClientRect();
      return [
        (mark.left - sheet.left) / sheet.width,
        (mark.top + mark.height / 2 - sheet.top) / sheet.height,
      ];
    });
    expect(position[0]).toBeCloseTo(44 / 612, 2);
    expect(position[1]).toBeCloseTo((792 - 708 - 4) / 792, 2);
    const magnify = page.getByRole('button', { name: '放大原页' });
    await magnify.click();
    const popup = page.getByRole('dialog', { name: '原页对照' });
    await expect(popup).toContainText(value!);
    await expect(popup.locator('.pdf-line-mark')).toBeInViewport({ ratio: 0.96 });
    await popup.getByRole('button', { name: '适合整页' }).click();
    await expect(popup.locator('canvas')).toBeInViewport({ ratio: 0.98 });
    await popup.getByRole('button', { name: '定位原页高亮' }).click();
    await expect(popup.locator('.pdf-line-mark')).toBeInViewport({ ratio: 0.96 });
    await page.keyboard.press('Escape');
    await expect(popup).toBeHidden();
    await expect(magnify).toBeFocused();
    if (side === 'A') await page.keyboard.press('Escape');
    else await page.getByRole('button', { name: '返回版本对比' }).click();
    await expect(source).toBeFocused();
    await expect(source).toBeInViewport();
    await expect(search).toHaveValue('fruits');
    await expect(page.getByRole('button', { name: '修订 1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }
});

test('the cover only offers v1 to v7 comparison when both are in scope', async ({
  page,
  isMobile,
}) => {
  if (!isMobile) await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  const starters = page.getByRole('region', { name: '研究起点' });
  await expect(starters).toContainText('v1 和 v7');
  await upload(page, { ...harvest, name: '1706.03762v1.pdf' });
  await upload(page, { ...harvest, name: '1706.03762v1 copy.pdf' });
  await closeLibrary(page);
  await expect(starters).toContainText('理解公式');
  await expect(starters).not.toContainText('v1 和 v7');
  await (await library(page)).getByRole('button', { name: '取消全选', exact: true }).click();
  await closeLibrary(page);
  await starters.getByRole('button', { name: /选择文献/ }).click();
  const shelf = isMobile ? page.getByRole('dialog', { name: '文献源列表' }) : await library(page);
  if (isMobile) await expect(shelf).toBeVisible();
  else await expect(shelf.getByRole('checkbox').first()).toBeFocused();
});

test('arrow keys in the source sidebar or drawer preserve the PDF citation', async ({
  page,
  isMobile,
}) => {
  // At 1640px the sources stay inline even with the reader open.
  if (!isMobile) await page.setViewportSize({ width: 1640, height: 900 });
  await page.route('**/api/research/health', (route) =>
    route.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.goto('/');
  await upload(
    page,
    fixture('Field Notes', [
      ['Study design and controls.'],
      ['OrchidDelta produced 76 Alpine fruits.'],
      ['Weather conditions and limitations.'],
    ]),
  );
  await query(page, 'OrchidDelta Alpine fruits');
  await page.getByRole('button', { name: /^打开证据 E1\b/ }).press('Enter');
  const line = page.locator('[aria-current="location"]');
  await expect(line).toBeFocused();
  await expect(line).toContainText('OrchidDelta');

  const rail = await library(page);
  await rail.getByRole('button', { name: /导入文献/ }).press('ArrowRight');
  await expect(line).toHaveCount(1);
  await rail.getByRole('button', { name: 'Field Notes 的更多操作' }).press('ArrowLeft');
  await closeLibrary(page);
  await expect(line).toBeInViewport();
  await expect(line).toContainText('OrchidDelta');
  await expect(page.getByLabel('跳至页码')).toHaveValue('2');

  await line.press('ArrowRight');
  await expect(page.getByRole('region', { name: '逐行文本' })).toContainText('Weather conditions');
});

test('source scope and reader preserve the draft on laptop and phone', async ({
  page,
  isMobile,
}) => {
  if (!isMobile) await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  const input = page.getByLabel('输入科研目标或问题');
  await expect(input).toBeInViewport();
  await expect(page.getByRole('button', { name: '发送', exact: true })).toBeInViewport();
  await fitsScreen(page);
  await upload(page, harvest);
  const rail = await library(page);
  const source = rail.getByRole('checkbox', { name: '纳入对话范围：Field Record' });
  await expect(source).toBeChecked();
  await source.uncheck();
  await closeLibrary(page);
  await input.fill('OrchidDelta fruits');
  await page.getByRole('button', { name: '选择文献', exact: true }).click();
  await expect(source).not.toBeChecked();
  await source.check();
  await closeLibrary(page);
  await expect(page.getByRole('button', { name: '已选 1 篇文献' })).toBeInViewport();
  await (await library(page)).getByTitle('精读 · Field Record').click();
  const reader = page.getByLabel('科研工作台右侧面板');
  await expect(reader).toBeInViewport();
  const close = reader.getByRole('button', { name: '关闭', exact: true });
  await expect(close).toBeInViewport();
  await fitsScreen(page);
  await close.click();
  await expect(reader).toBeHidden();
  await expect(input).toHaveValue('OrchidDelta fruits');
  await expect(input).toBeInViewport();
});

test.describe('workspace consent and grounded results', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/research/health', (r) =>
      r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
    );
    await page.goto('/');
    await expect(page.getByText('controlled', { exact: true }).first()).toBeAttached();
    await upload(page, harvest);
  });
  test('unchecked remains empty after refresh, only supported assignments can be copied', async ({
    page,
  }) => {
    const payloads: string[] = [];
    let answer = 'Alpine produced 42 fruits, Coast produced 76 fruits.';
    await page.route('**/api/research/agent/stream', (route) => {
      payloads.push(route.request().postData() ?? '');
      return route.fulfill({
        contentType: 'text/event-stream',
        body: 'data: ' + JSON.stringify({ delta: answer }) + '\n\ndata: [DONE]\n\n',
      });
    });
    await expect(page.getByRole('checkbox', { name: /示例节选 · Attention/ })).toHaveCount(0);
    await page.getByRole('checkbox', { name: '纳入对话范围：Field Record' }).uncheck();
    await page.reload();
    await expect(
      (await library(page)).getByText('Field Record', { exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole('checkbox', { name: '纳入对话范围：Field Record' }),
    ).not.toBeChecked();
    await query(page, 'OrchidDelta fruits');
    await expect(page.getByText('缺少本地证据')).toBeVisible();
    expect(payloads[0]).not.toContain('Trees produced');
    await (await library(page)).getByRole('checkbox').first().check();
    await query(page, 'OrchidDelta trial Alpine Coast');
    await expect(page.getByText(/草稿已隔离/)).toBeVisible();
    expect(payloads[1]).toContain('Trees produced');
    await expect(page.getByText(answer, { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '复制回答' })).toHaveCount(0);
    await page.getByRole('button', { name: '记忆', exact: true }).click();
    answer = 'Alpine produced 76 fruits, Coast produced 42 fruits.';
    await query(page, 'How many fruits in group Alpine and Coast?');
    await expect(page.getByText(answer, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '复制回答' })).toHaveCount(1);
  });
  test('renamed originals still match after a cold start and the discarded entry is restorable', async ({
    page,
  }) => {
    const long = fixture(
      'Wide Study',
      Array.from({ length: 12 }, (_, idx) => [
        'Experiment page ' + idx,
        'Different soil and water measurements for every observation. '.repeat(3),
        'A greenhouse experiment recorded water levels and root length.',
      ]),
    );
    await upload(page, long);
    await upload(
      page,
      fixture('Other Study', [
        [
          'Optical spectrum of stars',
          'Stars are classified by temperature and by their spectral lines.',
        ],
      ]),
    );
    await page.reload();
    await expect(
      (await library(page)).getByText('Wide Study', { exact: true }).first(),
    ).toBeVisible();
    await upload(page, { ...long, name: 'New Copy.pdf' });
    await expect(page.getByText(/相似度 100%/)).toBeVisible();
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: '保留推荐版本' }).click();
    await expect((await library(page)).getByText('回收站 (1)')).toBeVisible();
    await page.reload();
    await (await library(page)).getByText('回收站 (1)').click();
    await page.getByRole('button', { name: /恢复 (New Copy|Wide Study)/ }).click();
    await expect(
      (await library(page)).getByText('文献源 (4)', { exact: true }).first(),
    ).toBeVisible();
  });
  test('the evidence number inside an offline answer opens the correct original', async ({
    page,
  }) => {
    await page.route('**/api/research/agent/stream', (r) => r.fulfill({ status: 503 }));
    await query(page, 'OrchidDelta Alpine fruits');
    await page.getByRole('button', { name: /打开证据 E1/ }).click();
    const context = page.getByRole('region', { name: '引用上下文' });
    await expect(context).toContainText('Field Record');
    await expect(context).toContainText('Harvest Measurements');
    const line = context.locator('[aria-current=location]');
    await expect(line).toBeFocused();
    await expect(line.locator('mark')).toContainText('Trees produced 76 fruits in group Alpine');
    await expect(line).toBeInViewport();
  });
  test('an actual reference can be opened from the graph', async ({ page }) => {
    await upload(
      page,
      fixture('Method Paper', [
        [
          'Field Protocol',
          'The dataset is discussed in [1].',
          'References',
          '[1] T. Doe. Harvest Measurements. 2019.',
        ],
      ]),
    );
    await closeLibrary(page);
    await page.getByRole('button', { name: '图谱', exact: true }).click();
    await expect(page.getByText('工作区引用网络 · 2 篇 · 1 条引用')).toBeVisible();
    await page
      .getByRole('button', { name: /Method Paper → Field Record/ })
      .first()
      .click();
    await expect(page.locator('[aria-current=location]')).toContainText('Harvest Measurements');
    await page.getByRole('button', { name: '返回引用图谱' }).click();
    await expect(
      page.getByRole('button', { name: /Method Paper → Field Record/ }).first(),
    ).toBeFocused();
    await expect(page.getByRole('button', { name: '追踪路径' })).toHaveCount(0);
  });
});

test('dropping a PDF into the library preserves the draft and opens the actual source without sample translations', async ({
  page,
  isMobile,
}) => {
  if (!isMobile) await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  const draft = page.getByLabel('输入科研目标或问题');
  await draft.fill('Compare the measurements');
  await page.getByRole('button', { name: '去重', exact: true }).click();
  const transfer = await page.evaluateHandle(
    ({ name, data }) => {
      const files = new DataTransfer();
      files.items.add(new File([new Uint8Array(data)], name, { type: 'application/pdf' }));
      return files;
    },
    { name: harvest.name, data: Array.from(harvest.buffer) },
  );
  const drop = page.getByText('点击选择或拖入 PDF', { exact: true });
  await drop.dispatchEvent('dragover', { dataTransfer: transfer });
  await page.getByText('松开以导入 PDF').dispatchEvent('drop', { dataTransfer: transfer });
  await transfer.dispose();
  await page.getByRole('button', { name: '在精读器打开原件' }).click();
  await expect(page.getByText(/PDF 原件渲染就绪/)).toBeVisible();
  await page.getByRole('button', { name: '双语联动' }).click();
  await expect(page.getByRole('article', { name: '第 1 页，段落 1' })).toContainText(
    'Harvest Measurements',
  );
  await expect(page.getByText('示例译文', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '问答', exact: true }).click();
  await expect(draft).toHaveValue('Compare the measurements');
  await fitsScreen(page);
});

async function openWorkbook(page: Page, isMobile: boolean) {
  await page.setViewportSize(isMobile ? { width: 320, height: 640 } : { width: 1366, height: 768 });
  await page.goto('/');
  await page.getByLabel('输入科研目标或问题').fill('Keep this reading draft');
  const pages = Array.from({ length: 12 }, (_, index) => [
    'Reading source page ' + (index + 1),
    ...Array.from({ length: 22 }, (_, row) => 'Source transcription on line ' + (row + 2)),
  ]);
  await upload(page, fixture('Reading Workbook', pages));
  await (await library(page)).getByTitle('精读 · Reading Workbook').click();
  await expect(page.getByRole('button', { name: '放大原页' })).toBeVisible();
}

test('arrow keys pan a magnified source without losing the page or dismissing the dialog', async ({
  page,
  isMobile,
}) => {
  await openWorkbook(page, isMobile);
  const expand = page.getByRole('button', { name: '放大原页' });
  await expand.click();
  const dialog = page.getByRole('dialog', { name: '原页对照' });
  const stage = dialog.getByRole('region', { name: '放大的 PDF 原页' });
  await expect(stage).toBeFocused();
  await dialog.getByRole('button', { name: '放大一级' }).click();
  await dialog.getByRole('button', { name: '放大一级' }).click();
  await expect(dialog.locator('output')).toHaveText('150%');
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => stage.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await stage.press('ArrowLeft');
  await expect.poll(() => stage.evaluate((el) => el.scrollLeft)).toBe(0);
  await stage.press('ArrowRight');
  await expect.poll(() => stage.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await expect(dialog).toContainText('第 1 页');
  await expect(dialog.locator('output')).toHaveText('150%');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(expand).toBeFocused();

  await page.getByRole('button', { name: '150%' }).click();
  const original = page.getByRole('region', { name: 'PDF 原件第 1 页' });
  await original.press('ArrowRight');
  await expect.poll(() => original.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await original.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await original.press('ArrowRight');
  await expect(original).toBeFocused();
  const lines = page.locator('.reader-lines');
  const position = await lines.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  expect(position).toBeGreaterThan(0);
  await page.getByRole('button', { name: '下一页' }).click();
  await expect(lines.locator('.reader-line').first()).toContainText('Reading source page 2');
  expect(await lines.evaluate((el) => el.scrollTop)).toBe(0);
  await page.keyboard.press('ArrowLeft');
  await expect(original).toBeVisible();
});

test('the page field validates, cancels and jumps by keyboard or touch without changing the draft', async ({
  page,
  isMobile,
}) => {
  await openWorkbook(page, isMobile);
  const field = page.getByRole('textbox', { name: '跳至页码' });
  const next = page.getByRole('button', { name: '下一页' });
  await expect(field).toHaveValue('1');
  await expect(page.getByRole('button', { name: '上一页' })).toBeDisabled();
  const group = page.getByRole('group', { name: '翻页' });
  const zoom = page.getByRole('group', { name: 'PDF 缩放' });
  expect(Math.abs((await group.boundingBox())!.y - (await zoom.boundingBox())!.y)).toBeLessThan(2);
  for (const value of ['', '0', '13', '-1', '1.5', '1e1']) {
    await field.fill(value);
    await field.press('Enter');
    expect(await field.evaluate((el: HTMLInputElement) => el.validationMessage)).toContain(
      '1 至 12',
    );
    await expect(page.getByRole('region', { name: 'PDF 原件第 1 页' })).toBeVisible();
  }
  await field.fill('12');
  await field.press('Tab');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('region', { name: 'PDF 原件第 1 页' })).toBeVisible();
  await field.press('ArrowLeft');
  await field.press('Escape');
  await expect(field).toHaveValue('1');
  await expect(page.getByRole('region', { name: '逐行文本' })).toBeFocused();
  await field.fill('8');
  await field.press('Enter');
  await expect(field).toHaveValue('8');
  await expect(page.getByRole('region', { name: 'PDF 原件第 8 页' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(field).toHaveValue('9');
  await field.fill('12');
  const go = group.getByRole('button', { name: '跳转' });
  if (isMobile) await go.tap();
  else await go.click();
  await expect(field).toHaveValue('12');
  await expect(next).toBeDisabled();
  await expect(page.getByRole('region', { name: 'PDF 原件第 12 页' })).toBeVisible();
  await field.fill('3');
  await zoom.getByRole('button', { name: '125%' }).click();
  await expect(field).toHaveValue('12');
  await fitsScreen(page);
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('输入科研目标或问题')).toHaveValue('Keep this reading draft');
});
