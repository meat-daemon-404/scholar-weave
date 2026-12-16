import { fixture } from './pdf-fixture';
import { test, expect } from '@playwright/test';
test('rate limit retains evidence and user control; no automatic replay', async ({ page }) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
  );
  let requests = 0;
  await page.route('**/api/research/agent/stream', (r) => {
    requests++;
    if (requests === 1)
      return r.fulfill({
        status: 429,
        headers: { 'Retry-After': '4' },
        json: { error: 'provider_limit' },
      });
    return r.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"delta":"Our big Transformer model achieves 28.4 BLEU [E1]."}\n\ndata: [DONE]\n\n',
    });
  });
  await page.goto('/');
  const lamp = page.locator('.model-select i');
  await expect(page.getByText('controlled', { exact: true }).first()).toBeAttached();
  await expect(lamp).not.toHaveAttribute('data-online', 'true');
  const input = page.getByLabel('输入科研目标或问题');
  const question = 'Transformer 的 BLEU 分数是多少？';
  const submit = async () => {
    await input.fill(question);
    await input.press('Enter');
  };
  await submit();
  await expect(page.locator('.turn-recover')).toContainText('模型服务限流');
  await expect(page.locator('.turn-recover')).toContainText('本地证据');
  await page.getByRole('button', { name: '填回问题' }).click();
  await expect(input).toHaveValue(question);
  await input.press('Enter');
  await expect(page.locator('.turn-recover')).toHaveCount(2);
  await expect(page.locator('.model-select')).toContainText('可重试', { timeout: 9000 });
  expect(requests).toBe(1);
  await submit();
  await expect(lamp).toHaveAttribute('data-online', 'true');
  expect(requests).toBe(2);
});

test('the chart readout follows the selected bar, and reference repair is reversible', async ({
  page,
}) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.goto('/');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture('Original source', [
        ['Original source', 'Abstract', 'A study of measured inference latency in model tests.'],
      ]),
    );
  await expect(page.getByText('已入库「', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: /^写作/ }).first().click();
  await page.getByLabel('导入 CSV', { exact: true }).setInputFiles({
    name: 'measure.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'Method,Latency_ms\nModel-Reranking,10\nModel-Retrieval,20\nModel-Combined,30',
    ),
  });
  const chart = page.getByRole('img', { name: '图表预览' });
  await expect(page.getByLabel('查看柱形图数据点')).toBeVisible();
  await chart.locator('rect[rx="2"]').nth(1).click();
  await expect(page.locator('.viz-readout output')).toContainText(/Model-Retrieval.*ms.*20/);
  await page.getByLabel('查看柱形图数据点').selectOption('2');
  await expect(page.locator('.viz-readout output')).toContainText(/Model-Combined.*30/);
  await page.getByRole('button', { name: '写作自查', exact: true }).click();
  const draft = page.getByLabel('学术草稿', { exact: true });
  const before = 'Discussion [4].\n\n## 参考文献\n[4] Unknown';
  await draft.fill(before);
  await page.getByLabel('为 [4] 回选文献').selectOption({ index: 1 });
  await expect(draft).toHaveValue(/^Discussion \[4\]\.\n\n## 参考文献\n\[4\] (?!Unknown)/);
  await expect(page.getByLabel('为 [4] 回选文献')).toHaveCount(0);
  await page.getByRole('button', { name: '撤销替换草稿' }).click();
  await expect(draft).toHaveValue(before);
});

test('a damaged stream cannot mark a partial answer complete and retry remains manual', async ({
  page,
}) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
  );
  let requests = 0;
  const valid = 'data: {"delta":"Our big Transformer model achieves 28.4 BLEU [E1]."}\n\n';
  await page.route('**/api/research/agent/stream', (r) => {
    requests++;
    return r.fulfill({
      contentType: 'text/event-stream',
      body:
        (requests === 1
          ? 'data: {"reasoning":"discarded trace"}\n\n' + valid + 'data: {"delta":\n\n'
          : ': keepalive\n\n' + valid) + 'data: [DONE]\n\n',
    });
  });
  await page.goto('/');
  await expect(page.getByText('controlled', { exact: true }).first()).toBeAttached();
  const input = page.getByLabel('输入科研目标或问题');
  const question = 'Transformer 的 BLEU 分数是多少？';
  await input.fill(question);
  await input.press('Enter');
  await expect(page.locator('.turn-recover')).toContainText('模型输出中断');
  await expect(page.locator('.turn-recover')).toContainText('本地证据');
  await expect(page.locator('.turn-reasoning')).toHaveCount(0);
  await expect(page.locator('.model-select i')).not.toHaveAttribute('data-online', 'true');
  await page.getByRole('button', { name: '填回问题' }).click();
  await expect(input).toHaveValue(question);
  expect(requests).toBe(1);
  await input.press('Enter');
  await expect(page.locator('.model-select i')).toHaveAttribute('data-online', 'true');
  await expect(page.locator('.turn-recover')).toHaveCount(1);
  expect(requests).toBe(2);
});
