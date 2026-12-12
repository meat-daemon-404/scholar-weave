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
    await expect(page.locator('[aria-current=location]')).toContainText('Harvest Measurements');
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
  });
});
