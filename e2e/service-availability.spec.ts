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

test('a short screen keeps both local scores and the manual recovery action above the composer', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
  );
  let requests = 0;
  await page.route('**/api/research/agent/stream', (r) => {
    requests++;
    return r.fulfill({
      status: 429,
      headers: { 'Retry-After': '60' },
      json: { error: 'provider_limit' },
    });
  });
  await page.goto('/');
  await expect(page.locator('.model-select')).toContainText('controlled');
  const input = page.getByLabel('输入科研目标或问题');
  const question = 'Transformer 的 BLEU 分数是多少？';
  await input.fill(question);
  await input.press('Enter');
  const restore = page.getByRole('button', { name: '填回问题' });
  const proof = page.locator('.quick-readout');
  const german = proof.getByRole('button', { name: /28.4 BLEU/ });
  const french = proof.getByRole('button', { name: /41.8 BLEU/ });
  await expect(proof).toContainText('非原件');
  for (const control of [restore, german, french]) {
    await expect(control).toBeInViewport({ ratio: 0.99 });
  }
  await expect(page.locator('.turn-recover')).toContainText('本地证据');
  await french.click();
  await expect(page.locator('[aria-current=location] mark').first()).toContainText('41.8 BLEU');
  await page.getByRole('button', { name: '返回问答', exact: true }).click();
  await expect(french).toBeFocused();
  await restore.press('Enter');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(question);
  await input.fill('保留我的新问题');
  await expect(restore).toBeDisabled();
  await expect(input).toHaveValue('保留我的新问题');
  expect(requests).toBe(1);
});

test('service fallback respects readers who have scrolled back during the request', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
  );
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/research/agent/stream', async (r) => {
    await gate;
    await r.fulfill({ status: 503, json: { error: 'provider_unavailable' } });
  });
  await page.goto('/');
  await expect(page.locator('.model-select')).toContainText('controlled');
  const input = page.getByLabel('输入科研目标或问题');
  await input.fill(
    '请逐句标记出处，保留原始读数。'.repeat(12) + 'Transformer 的 BLEU 分数是多少？',
  );
  await input.press('Enter');
  const pane = page.locator('.chat-scroll');
  try {
    await expect(page.locator('.quick-readout')).toBeVisible();
    await pane.evaluate(async (el) => {
      el.scrollTop = 0;
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    });
    await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBe(0);
  } finally {
    release();
  }
  await expect(page.locator('.turn-recover')).toContainText('模型服务暂不可用');
  expect(await pane.evaluate((el) => el.scrollTop)).toBe(0);
});

for (const response of ['quarantine', 'timeout'] as const) {
  test(
    'keep source measurements visible after ' + response + ' on a short phone',
    async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.route('**/api/research/health', (r) =>
        r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
      );
      let calls = 0;
      await page.route('**/api/research/agent/stream', (r) => {
        calls++;
        if (response === 'timeout') return r.fulfill({ status: 504, json: { error: 'timeout' } });
        const delta = 'Alpine produced 42 fruits, Coast produced 76 fruits.';
        return r.fulfill({
          contentType: 'text/event-stream',
          body: 'data: ' + JSON.stringify({ delta }) + '\n\ndata: [DONE]\n\n',
        });
      });
      await page.goto('/');
      await expect(page.locator('.model-select')).toContainText('controlled');
      await page
        .locator('input[type=file]')
        .first()
        .setInputFiles(
          fixture(
            'Field Record - Harvest Measurements in a Changing Climate - Multi Region Control Group and Longitudinal Research 2025',
            [
              [
                'Harvest Measurements',
                'OrchidDelta trial. Trees produced 76 fruits in group Alpine and 42 fruits in group',
                'Coast. Weather conditions were recorded separately.',
              ],
            ],
          ),
        );
      await expect(page.locator('.scan-launch[data-demo=false]')).toBeVisible();
      const question = page.getByLabel('输入科研目标或问题');
      await question.fill('OrchidDelta Alpine fruits');
      await page.getByRole('button', { name: '发送', exact: true }).click();
      const turn = page.locator('.research-turn').last();
      const safe = turn.locator('.answer-status');
      await expect(safe).toContainText(response === 'timeout' ? '原文摘录' : '草稿已隔离');
      await expect(safe).toBeInViewport({ ratio: 0.99 });
      const proof = turn.locator('.extract-measure');
      await expect(proof).toHaveText(['76 fruits', '42 fruits']);
      for (const reading of await proof.all())
        await expect(reading).toBeInViewport({ ratio: 0.99 });
      if (response === 'quarantine') {
        await expect(turn.getByRole('button', { name: '复制回答' })).toHaveCount(0);
        await expect(turn).not.toContainText('Alpine produced 42 fruits');
        const summary = turn.locator('.claim-review summary');
        await expect(turn.getByRole('button', { name: '查看本轮审计' })).toBeInViewport({
          ratio: 1,
        });
        await summary.click();
        await expect(turn.getByRole('button', { name: '仅据 E1 追问' })).toBeInViewport({
          ratio: 0.99,
        });
        await expect(summary).toBeInViewport({ ratio: 0.99 });
        await summary.press('Enter');
        await expect(safe).toBeInViewport({ ratio: 0.99 });
        await expect(turn.locator('.claim-review')).not.toHaveAttribute('open', '');
      } else {
        await expect(turn.locator('.turn-recover')).toContainText('超时');
        await expect(turn.getByRole('button', { name: '填回问题' })).toBeInViewport({ ratio: 1 });
      }
      await proof.last().click();
      await expect(page.locator('[aria-current=location]').first()).toContainText('42 fruits');
      await page.getByRole('button', { name: '返回问答', exact: true }).click();
      await expect(proof.last()).toBeFocused();
      expect(calls).toBe(1);
    },
  );
}
