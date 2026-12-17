import { expect, test, type Page } from '@playwright/test';

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await button(page, '写作与制图').click();
  await expect(page.getByRole('img', { name: '图表预览' })).toBeVisible();
});

test('a long source name does not squeeze edit/import targets on a phone', async ({ page }) => {
  const name = '低资源数据集-消融实验-2026-修订版-' + 'abcdefghij'.repeat(5) + '.csv';
  await page.getByLabel('导入 CSV', { exact: true }).setInputFiles({
    name,
    mimeType: 'text/csv',
    buffer: Buffer.from('Method,Accuracy,Latency\nA,84,34\nB,90,26'),
  });
  const studio = page.getByLabel('科研工作台右侧面板');
  const filename = studio.getByText(name, { exact: true });
  await expect(filename).toBeVisible();
  for (const width of [320, 390, 480]) {
    await page.setViewportSize({ width, height: 740 });
    for (const item of [filename, button(page, '编辑数据'), studio.getByText('导入 CSV')]) {
      await expect(item).toBeInViewport({ ratio: 0.99 });
      expect(await item.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
    await expect(studio.getByText('2 行 × 3 列')).toBeVisible();
  }
  await button(page, '编辑数据').click();
  await expect(page.getByLabel('实验 CSV 数据')).toHaveValue(/A,84,34/);
});

test('the scatter preview offers only valid axes and returns focus to the figure', async ({
  page,
}) => {
  await page.getByLabel('图表类型').selectOption('scatter');
  const png = button(page, '导出 3× PNG');
  await expect(png).toBeDisabled();
  const prompt = page.getByRole('group', { name: '选择散点图横轴' });
  await expect(prompt).toContainText('BLEU');
  await expect(prompt.getByRole('button')).toHaveText(['Params_M', 'Latency_ms']);
  await button(page, 'Latency_ms').press('Enter');
  const plot = page.getByRole('img', { name: '图表预览' });
  await expect(plot).toBeFocused();
  await expect(plot).toContainText('Latency_ms vs BLEU');
  await expect(page.getByLabel('散点图横轴', { exact: true })).toHaveValue('Latency_ms');
  await expect(png).toBeEnabled();
  await page.getByLabel('指标列').selectOption('Latency_ms');
  await expect(png).toBeDisabled();
  await expect(prompt.getByRole('button')).toHaveText(['BLEU', 'Params_M']);
  await page.getByLabel('散点图横轴', { exact: true }).selectOption('BLEU');
  await expect(plot).toContainText('BLEU vs Latency_ms');
});

test('settings and preview form a keyboard round trip even with the editor open', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await button(page, '编辑数据').click();
  await button(page, '图表设置').press('Enter');
  await expect(page.getByLabel('图表类型')).toBeFocused();
  await button(page, '返回预览 ↑').press('Enter');
  const plot = page.getByRole('img', { name: '图表预览' });
  await expect(plot).toBeFocused();
  await expect(plot).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press('Tab');
  await expect(button(page, '查看英文图注')).toBeFocused();
});

test('charts with too little data lead back to the CSV, and extra axes stay accessible', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 650 });
  const csv = page.getByLabel('实验 CSV 数据');
  const data = 'Method,Accuracy\nA,84\nB,90';
  await button(page, '编辑数据').click();
  await csv.fill(data);
  await button(page, '完成编辑').click();
  await page.getByLabel('图表类型').selectOption('radar');
  await expect(page.getByRole('group', { name: '雷达图需要至少三个数值列' })).toContainText(
    '已识别 1 个数值列',
  );
  await expect(button(page, '下载 SVG')).toBeDisabled();
  await button(page, '检查数据').press('Enter');
  await expect(csv).toBeFocused();
  await expect(csv).toHaveValue(data);
  const longColumn = 'TotalTrainingTime'.repeat(4);
  await csv.fill(
    `Method,Accuracy,${longColumn},Recall,Throughput,Latency\nA,84,10,88,120,37\nB,90,12,93,130,32`,
  );
  await button(page, '完成编辑').click();
  await expect(button(page, '下载 SVG')).toBeEnabled();
  await page.getByLabel('图表类型').selectOption('scatter');
  const prompt = page.getByRole('group', { name: '选择散点图横轴' });
  await expect(prompt.getByRole('button')).toHaveText([
    longColumn,
    'Recall',
    'Throughput',
    '更多指标',
  ]);
  for (const el of [prompt, button(page, longColumn)]) {
    expect(await el.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  }
  await button(page, '更多指标').press('Enter');
  const select = page.getByLabel('散点图横轴', { exact: true });
  await expect(select).toBeFocused();
  await select.selectOption('Latency');
  await expect(page.getByRole('img', { name: '图表预览' })).toContainText('Latency vs Accuracy');
  await expect(button(page, '下载 SVG')).toBeEnabled();
});

test('a previous export cannot clear a repeated success or a newer CSV error', async ({ page }) => {
  // Keep the success interval independent of disk/download latency.
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
  const success = page.getByText('已导出 scholarweave-chart.svg', { exact: true });
  async function downloadSvg() {
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      button(page, '下载 SVG').click(),
    ]);
    await file.delete();
    await expect(success).toBeVisible();
  }
  await downloadSvg();
  await page.clock.fastForward(1_200);
  await downloadSvg();
  await page.clock.fastForward(900);
  await expect(success).toBeVisible();
  await page.clock.fastForward(1_200);
  await expect(success).toBeHidden();

  await downloadSvg();
  await page.getByLabel('导入 CSV', { exact: true }).setInputFiles({
    name: 'empty.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('  '),
  });
  const error = page.getByText('CSV 文件为空。', { exact: true });
  await expect(error).toBeVisible();
  await page.clock.fastForward(2_100);
  await expect(error).toBeVisible();
  await button(page, '方法架构图').click();
  await expect(error).toBeHidden();
});

test('code copy errors stay next to the action and stale writes cannot label a new chart', async ({
  page,
}) => {
  await page.evaluate(() => {
    let attempts = 0;
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          attempts += 1;
          if (attempts === 1) throw new DOMException('denied');
          if (attempts === 3)
            await new Promise<void>((resolve) => {
              window.addEventListener('finish-copy', () => resolve(), { once: true });
            });
        },
      },
    });
  });

  await button(page, 'LaTeX 三线表').click();
  await button(page, '复制').click();
  const failed = page.getByRole('region', { name: '图表代码' }).getByText(/复制失败/);
  await expect(failed).toBeInViewport();
  await button(page, '重试').click();
  await expect(button(page, '已复制 ✓')).toBeVisible();
  await expect(failed).toHaveCount(0);

  await page.getByLabel(/汇总行/).uncheck();
  expect(await button(page, '已复制 ✓').count()).toBe(0);
  await button(page, '复制').click();
  await expect(button(page, '复制中…')).toBeDisabled();
  await button(page, 'TikZ').click();
  await page.evaluate(async () => {
    window.dispatchEvent(new Event('finish-copy'));
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
  expect(await button(page, '已复制 ✓').count()).toBe(0);
  await expect(button(page, '复制')).toBeEnabled();
});

test('receipts do not move phone controls or claim an edited figure was downloaded', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const settings = page.getByRole('heading', { name: '图表设置' });
  const status = page.locator('.viz-exports [role=status]');
  // Finish the pane entry and scroll the settings fully into view before comparing coordinates.
  await settings.scrollIntoViewIfNeeded();
  await expect(button(page, '下载 SVG')).toBeInViewport({ ratio: 1 });
  const before = await settings.boundingBox();
  const download = page.waitForEvent('download');
  await button(page, '下载 SVG').click();
  await (await download).delete();
  await expect(status).toContainText('已导出');
  expect(await settings.boundingBox()).toEqual(before);
  await button(page, '编辑数据').click();
  await page.getByLabel('实验 CSV 数据').fill('Method,Latency_ms\nOrchid,11\nFern,35');
  await button(page, '完成编辑').click();
  await expect(status).toBeEmpty();
  const point = page.getByLabel('查看柱形图数据点');
  await point.selectOption('1');
  await expect(page.locator('.viz-readout')).toContainText('2 / 2');
  await expect(page.locator('.viz-readout output')).toContainText(/Fern.*35/);
  await page.getByLabel('导入 CSV', { exact: true }).setInputFiles({
    name: 'blank.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('  '),
  });
  await expect(page.getByRole('alert').filter({ hasText: 'CSV 文件为空' })).toBeInViewport();
  await expect(point).toHaveValue('1');
});

test('PNG encoding failure offers a working vector export instead of a false receipt', async ({
  page,
}) => {
  await page.evaluate(() => {
    HTMLCanvasElement.prototype.toBlob = function (callback) {
      callback(null);
    };
  });
  await button(page, '导出 3× PNG').click();
  await expect(page.getByText(/PNG 导出失败，请重试或下载 SVG/)).toBeVisible();
  await expect(button(page, '导出 3× PNG')).toBeEnabled();
  const download = page.waitForEvent('download');
  await button(page, '下载 SVG').click();
  expect((await download).suggestedFilename()).toBe('scholarweave-chart.svg');
  await expect(page.locator('.viz-exports [role=status]')).toContainText(
    '已导出 scholarweave-chart.svg',
  );
});

test('a delayed PNG result cannot replace the import warning for a newer action', async ({
  page,
}) => {
  await page.evaluate(() => {
    HTMLCanvasElement.prototype.toBlob = function (callback) {
      window.addEventListener('finish-encoding', () => callback(null), { once: true });
      document.body.dataset.encoding = 'pending';
    };
  });
  await button(page, '导出 3× PNG').click();
  await expect(page.locator('body')).toHaveAttribute('data-encoding', 'pending');
  await expect(button(page, '导出 3× PNG')).toBeDisabled();
  await page.getByLabel('导入 CSV', { exact: true }).setInputFiles({
    name: 'blank.csv',
    mimeType: 'text/csv',
    buffer: Buffer.alloc(0),
  });
  const warning = page.getByRole('alert').filter({ hasText: 'CSV 文件为空' });
  await expect(warning).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('finish-encoding')));
  await button(page, '查看英文图注').click();
  await expect(warning).toBeVisible();
  await expect(page.locator('.viz-exports [role=status]')).toBeEmpty();
});

test('long radar axes and similar series retain their full names inside the exported figure', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 });
  const names = [
    '多任务联合学习与检索增强消融实验模型_基础组',
    '多任务联合学习与检索增强消融实验模型_实验组',
    'Contrastive Learning with Retrieval <A&B>',
  ];
  const metrics = [
    'Validation accuracy on the held-out replication dataset (%)',
    '推理时延_无缓存条件下的中位数（毫秒）',
    'Long_context_retrieval_normalized_score_without_augmentation',
    'Token_Throughput_per_Second',
  ];
  await page.getByLabel('导入 CSV', { exact: true }).setInputFiles({
    name: 'replication.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'Method,' + metrics.join(','),
        ...names.map((n, i) => n + ',' + [77 + i, 12 + i, 90 - i, 33 + i].join(',')),
      ].join('\n'),
    ),
  });
  await expect(
    page.getByLabel('科研工作台右侧面板').getByText('replication.csv', { exact: true }),
  ).toBeVisible();
  await page.getByLabel('图表类型').selectOption('radar');
  const figure = page.getByRole('img', { name: '图表预览' }).locator('svg');
  await expect(figure.locator('polygon')).toHaveCount(7);
  const texts = await figure.locator('text').allTextContents();
  for (const name of [...metrics, ...names]) expect(texts).toContain(name);
  const fits = await figure.evaluate((svg: SVGSVGElement) => {
    const { width, height } = svg.viewBox.baseVal;
    const boxes = Array.from(svg.querySelectorAll('text'), (t) => t.getBBox());
    return boxes.every(
      (b, i) =>
        b.x >= 0 &&
        b.y >= 0 &&
        b.x + b.width <= width &&
        b.y + b.height <= height &&
        boxes
          .slice(i + 1)
          .every(
            (a) =>
              b.x + b.width <= a.x ||
              a.x + a.width <= b.x ||
              b.y + b.height <= a.y ||
              a.y + a.height <= b.y,
          ),
    );
  });
  expect(fits).toBe(true);
  const file = page.waitForEvent('download');
  await button(page, '下载 SVG').click();
  const raw = Buffer.concat(await (await (await file).createReadStream()).toArray()).toString(
    'utf8',
  );
  expect(
    await page.evaluate((source) => {
      const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
      return Array.from(doc.querySelectorAll('text'), (t) => t.textContent);
    }, raw),
  ).toEqual(texts);
});

test('crowded scatter plots keep the fit, repeated observations and full labels legible', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 });
  const names = [
    '多任务联合学习与检索增强消融实验模型_基础组',
    '多任务联合学习与检索增强消融实验模型_实验组',
    'Contrastive Learning with Retrieval <A&B>',
    'Contrastive Learning with Retrieval <A&C>',
  ];
  const values = ['77,14', '77,14', '88,21.9', '88,22'];
  await page.getByLabel('导入 CSV', { exact: true }).setInputFiles({
    name: 'points.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      ['Method,Accuracy,Latency_ms', ...names.map((n, i) => n + ',' + values[i])].join('\n'),
    ),
  });
  await expect(
    page.getByLabel('科研工作台右侧面板').getByText('points.csv', { exact: true }),
  ).toBeVisible();
  await page.getByLabel('图表类型').selectOption('scatter');
  await page.getByLabel('散点图横轴', { exact: true }).selectOption('Latency_ms');
  const plot = page.getByRole('img', { name: '图表预览' });
  await expect(plot.locator('circle')).toHaveCount(3);
  await expect(plot).toContainText('n = 2');
  const texts = await plot.locator('text').allTextContents();
  for (const name of names) expect(texts).toContain(name);
  await expect(plot.locator('text').filter({ hasText: /R²/ })).toBeVisible();
  const clean = await plot.locator('svg').evaluate((svg) => {
    const frame = svg.getBoundingClientRect();
    const boxes = Array.from(svg.querySelectorAll('text,circle'), (el) =>
      el.getBoundingClientRect(),
    );
    // Raw coordinates can be closer than a point diameter. Labels must still clear both.
    return Array.from(svg.querySelectorAll('text')).every((t) => {
      const b = t.getBoundingClientRect();
      return (
        b.left >= frame.left &&
        b.top >= frame.top &&
        b.right <= frame.right &&
        b.bottom <= frame.bottom &&
        boxes.filter(
          (a) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top,
        ).length === 1
      );
    });
  });
  expect(clean).toBe(true);
  await button(page, '插入草稿').click();
  const draft = page.getByLabel('学术草稿', { exact: true });
  await expect(draft).toHaveValue(/n=4/);
  const src = await page
    .getByRole('group', { name: /^草稿插图：图 1/ })
    .locator('img')
    .getAttribute('src');
  expect(decodeURIComponent(src!)).toContain('X = 21.9');
});

test('short landscape keeps the chart, selected reading and export actions together', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 568, height: 320 } : { width: 844, height: 390 });
  const plot = page.getByRole('img', { name: '图表预览' });
  const svg = button(page, '下载 SVG');
  const point = page.getByLabel('查看柱形图数据点');
  const within = async () => {
    await expect(plot).toBeInViewport({ ratio: 0.99 });
    await expect(svg).toBeInViewport({ ratio: 0.99 });
    await expect(button(page, '插入草稿')).toBeInViewport({ ratio: 0.99 });
  };
  await within();
  await page.getByLabel('导入 CSV', { exact: true }).setInputFiles({
    name: 'results.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Method,Latency_ms\nOrchid,11\nFern,35\nPine,17'),
  });
  await expect(plot).toContainText('Fern');
  await expect(point).toBeInViewport({ ratio: 0.99 });
  await point.selectOption('1');
  await button(page, '图表设置').click();
  await expect(page.getByLabel('图表类型')).toBeFocused();
  await button(page, '返回预览 ↑').press('Enter');
  await expect(plot).toBeFocused();
  await within();
  const download = page.waitForEvent('download');
  await svg.click();
  expect((await download).suggestedFilename()).toMatch(/\.svg$/);
  await button(page, '专注展示').click();
  await expect(button(page, '退出展示')).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press('Escape');
  await expect(button(page, '专注展示')).toBeFocused();
  await within();
  await expect(point).toHaveValue('1');
  await expect(point).toBeInViewport({ ratio: 0.99 });
});

test('reselecting a CSV keeps the old reading labelled until the newest file wins', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 568, height: 320 } : { width: 1366, height: 768 });
  const data = (name: string, method: string) => ({
    name,
    mimeType: 'text/csv',
    buffer: Buffer.from(method ? 'Method,Latency_ms\n' + method + ',11\nFern,35' : ' '),
  });
  const input = page.getByLabel('导入 CSV', { exact: true });
  const plot = page.getByRole('img', { name: '图表预览' });
  const select = page.getByLabel('查看柱形图数据点');
  const retry = button(page, '重新选择 CSV');
  const alert = page.getByRole('alert').filter({ hasText: 'CSV 文件为空' });
  await input.setInputFiles(data('baseline.csv', 'Orchid'));
  await expect(plot).toContainText('Orchid');
  await select.selectOption('1');
  await input.setInputFiles(data('blank.csv', ''));
  await expect(alert).toContainText('blank.csv');
  await expect(alert).toContainText('仍显示原数据');
  await expect(retry).toBeInViewport({ ratio: 0.99 });
  await expect(select).toBeInViewport({ ratio: 0.99 });
  await expect(select).toHaveValue('1');
  const download = page.waitForEvent('download');
  await button(page, '下载 SVG').click();
  await (await download).delete();
  await expect(alert).toBeVisible();
  await page.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = function (this: File) {
      if (this.name !== 'slow.csv') return read.call(this);
      return new Promise<string>((resolve) => {
        window.addEventListener('release-csv', () => resolve('Method,Latency_ms\nStale,42'), {
          once: true,
        });
      });
    };
  });
  async function reselect(name: string, method: string) {
    const chooser = page.waitForEvent('filechooser');
    await retry.press('Enter');
    await (await chooser).setFiles(data(name, method));
  }
  await reselect('slow.csv', 'Stale');
  await expect(page.getByRole('status').filter({ hasText: '正在读取 CSV' })).toContainText(
    'slow.csv',
  );
  await expect(input).toBeFocused();
  await reselect('retry.csv', 'Fresh');
  await expect(plot).toContainText('Fresh');
  await page.evaluate(() => window.dispatchEvent(new Event('release-csv')));
  await expect(plot).toContainText('Fresh');
  await expect(plot).not.toContainText('Stale');
  await expect(retry).toHaveCount(0);
  await expect(select).toBeInViewport({ ratio: 0.99 });
});

test('phone exports identify the retained data and lead back to retry after a rejected file', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const input = page.getByLabel('导入 CSV', { exact: true });
  await input.setInputFiles({
    name: 'run.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Group,Score\nA,17\nB,32'),
  });
  await expect(page.getByLabel('查看柱形图数据点')).toBeVisible();
  await input.setInputFiles({ name: 'empty.csv', mimeType: 'text/csv', buffer: Buffer.alloc(0) });
  const back = button(page, '回到导入 ↑');
  await expect(page.getByRole('alert').filter({ hasText: 'empty.csv' })).toBeInViewport({
    ratio: 0.99,
  });
  const download = page.waitForEvent('download');
  await button(page, '下载 SVG').click();
  await (await download).delete();
  await expect(back).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator('.viz-retained').getByText('run.csv')).toBeVisible();
  await back.press('Enter');
  await expect(input).toBeFocused();
  await expect(button(page, '重新选择 CSV')).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByRole('alert').filter({ hasText: 'empty.csv' })).toBeInViewport({
    ratio: 0.99,
  });
});
