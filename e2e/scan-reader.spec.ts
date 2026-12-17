import { expect, test, type Page } from '@playwright/test';
import { fixture } from './pdf-fixture';
test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 1366, height: 768 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.route('**/api/research/{agent,arxiv,models}/**', (r) => r.abort());
  await page.goto('/');
});

const action = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function scans(page: Page) {
  await action(page, '文献与版本').click();
  await action(page, '扫描件 OCR').click();
  await page.getByLabel('选择解析文献').selectOption({ label: 'Scan study' });
}

test('a blank PDF page has an address but no fictitious line and does not count as scanned text', async ({
  page,
}) => {
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture('Scan study', [
        [
          'Measurements',
          'Model B accuracy was 84.12345%.',
          'The control cohort was monitored for two weeks.',
        ],
        [],
      ]),
    );
  await expect(page.locator('.scan-launch[data-demo=false]')).toBeVisible();
  await scans(page);
  const card = action(page, '查看第 2 页的 PDF 原件');
  await expect(page.locator('.scan-page[data-quality=blank]')).toBeVisible();
  await card.press('Enter');
  const context = page.locator('.reader-context');
  await expect(context).toBeFocused();
  await expect(context).toHaveAccessibleDescription(/正文区空白/);
  await expect(context.locator('.reader-line')).toHaveCount(0);
  await expect(context.locator('.reader-scan')).toHaveText('核对原生页 · 1/2');
  await expect(context.locator('.pdf-window[aria-busy=false]')).toHaveAccessibleName(
    'PDF 原件第 2 页',
  );
  await page.keyboard.press('ArrowLeft');
  await expect(context.locator('.reader-line button').first()).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(context.locator('.reader-lines')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(card).toBeFocused();
});

test('a low quality OCR draft stays readable beside the source without pretending to be a match', async ({
  page,
  isMobile,
}) => {
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture('Scan study', [
        ['Measurements', 'Model B accuracy was 84.12345%.'],
        ['Results', 'Model B accuracy was 87.98765%.'],
      ]),
    );
  await expect(page.locator('.scan-launch[data-demo=false]')).toBeVisible();
  await stageScans(page, false);
  const card = action(page, '查看第 2 页的 PDF 原件');
  await card.press('Enter');
  const context = page.locator('.reader-context');
  await expect(context).toBeFocused();
  await expect(context.locator('.reader-scan')).toHaveText('检测范围');
  await expect(context.locator('.reader-location')).toContainText('仅供人工核对');
  const summary = context.locator('.reader-ocr-draft summary');
  await expect(summary).toContainText('未纳入检索或自动对照');
  await summary.press('Enter');
  const draft = page.getByRole('region', { name: '第 2 页识别草稿' });
  await expect(draft).toContainText('87.9?');
  await page.keyboard.press('Tab');
  await expect(draft).toBeFocused();
  const original = context.locator('.pdf-window[aria-busy=false]');
  await expect(original).toBeVisible();
  await expect(context.locator('.reader-line, mark, .pdf-line-mark')).toHaveCount(0);
  const box = (await original.boundingBox())!;
  const text = (await draft.boundingBox())!;
  expect(text.y + text.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  expect(page.viewportSize()!.height - box.y).toBeGreaterThan(175);
  if (isMobile) expect(text.y + text.height).toBeLessThanOrEqual(box.y);
  else expect(text.x).toBeGreaterThanOrEqual(box.x + box.width);
  expect(await draft.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  await page.keyboard.press('ArrowLeft');
  await expect(context.locator('.reader-location')).toContainText('OCR 识别失败');
  await expect(draft).toHaveCount(0);
  await expect(context).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(summary).toBeVisible();
  await expect(draft).not.toBeVisible();
  await expect(context).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card).toBeFocused();
});

async function stageScans(page: Page, missing: boolean) {
  // Only stage recognition states in this isolated test library. The same
  // synthetic PDF bytes still go through the actual PDF renderer.
  await page.evaluate(async (missing) => {
    const load = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const db = await load(indexedDB.open('scholar_weave_pdfs_v1'));
    try {
      const all = await load(db.transaction('paper_pages').objectStore('paper_pages').getAll());
      if (all.length !== 1) throw Error('Expected exactly one test paper');
      const doc = all[0];
      doc.pages = Array.from({ length: doc.pages.length }, (_, i) =>
        i === doc.pages.length - 1
          ? {
              num: i + 1,
              text: '',
              lines: [],
              ocrStatus: 'low-quality',
              ocrDraft: 'Uncertain 87.9? ' + 'unverified_token_'.repeat(42),
            }
          : { num: i + 1, text: '', lines: [], ocrStatus: 'failed' },
      );
      if (missing)
        await load(db.transaction('binaries', 'readwrite').objectStore('binaries').delete(doc.id));
      doc.text = '';
      await load(
        db.transaction('paper_pages', 'readwrite').objectStore('paper_pages').put(doc, doc.id),
      );
    } finally {
      db.close();
    }
  }, missing);
  await page.reload();
  await scans(page);
}

test('a retry at the end of a filtered scan list keeps its draft, focus and error at the source', async ({
  page,
}) => {
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture(
        'Scan study',
        Array.from({ length: 36 }, (_, i) => [
          'Measurements for experimental trial ' + (i + 1) + '.',
          'We monitored temperature and soil humidity.',
        ]),
      ),
    );
  await expect(page.locator('.scan-launch[data-demo=false]')).toBeVisible();
  await stageScans(page, true);
  const filter = action(page, '仅看待核对 (36)');
  await filter.click();
  await action(page, '继续查看 · 还剩 6 项').click();
  const card = page.locator('.scan-page').last();
  await card.locator('summary').click();
  const retry = action(page, '重新识别此页 · 第 36 页');
  await retry.scrollIntoViewIfNeeded();
  await retry.press('Enter');
  const message = card.getByRole('status');
  await expect(message).toContainText('未读到本地原件');
  await expect(message).toBeInViewport({ ratio: 1 });
  await expect(retry).toBeFocused();
  await expect(retry).toBeInViewport({ ratio: 1 });
  await expect(retry).toHaveAccessibleDescription(/第 36 页.*未更新/);
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.scan-page')).toHaveCount(36);
  await expect(card.locator('details[open]')).toContainText('Uncertain 87.9?');
  await action(page, '查看第 36 页的 PDF 原件').click();
  await expect(page.locator('.pdf-recovery')).toContainText('未读到本地原件');
  await page.keyboard.press('Escape');
  await expect(action(page, '查看第 36 页的 PDF 原件')).toBeFocused();
  await expect(message).toBeVisible();
});
