import { expect, test, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

async function ask(page: Page, question: string) {
  await page.getByLabel('输入科研目标或问题').fill(question);
  await page.getByRole('button', { name: '发送', exact: true }).click();
  const turn = page.locator('.research-turn').last();
  await expect(turn.locator('.question-bubble')).toHaveText(question);
  await expect(turn.locator('.answer-status')).not.toHaveAttribute('data-state', 'pending');
  return turn;
}

test('the local warning describes what the current evidence cannot verify', async ({ page }) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.goto('/');
  const wrong = await ask(page, 'Transformer 在 WMT 2014 英译法取得了 28.4 BLEU 吗？');
  await expect(wrong.locator('.excerpt-warn')).toContainText(
    /本次证据未能核实.*28\.4.*数值、单位和归属/,
  );
  await expect(wrong.locator('.extract-text').first()).toContainText(
    '28.4 BLEU on WMT 2014 English-to-German',
  );
  await expect(wrong.locator('.answer-status')).toContainText('原文摘录');
  const valid = await ask(page, 'Transformer 在 WMT 2014 英译法取得了 41.8 BLEU 吗？');
  await expect(valid.locator('.excerpt-warn')).toHaveCount(0);
});

test('a simulated swapped score stays out of the final answer and clipboard', async ({ page }) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
  );
  let delta = '错误归属：英译法取得了 28.4 BLEU [E1]。';
  await page.route('**/api/research/agent/stream', (r) =>
    r.fulfill({
      contentType: 'text/event-stream',
      body: 'data: ' + JSON.stringify({ delta }) + '\n\ndata: [DONE]\n\n',
    }),
  );
  await page.goto('/');
  await expect(page.getByText('controlled', { exact: true }).first()).toBeAttached();
  const wrong = await ask(page, 'Transformer WMT 2014 BLEU');
  await expect(wrong.locator('.answer-status')).toContainText('草稿已隔离');
  await expect(wrong).not.toContainText('错误归属');
  await expect(wrong.getByRole('button', { name: '复制回答' })).toHaveCount(0);
  delta = '英译德取得了 28.4 BLEU [E1]。';
  const valid = await ask(page, 'Transformer WMT 2014 英译德 BLEU');
  await expect(valid.locator('.answer-status')).toContainText('语义待复核');
  await expect(valid.getByRole('button', { name: '复制回答' })).toBeVisible();
});
