import { expect, test, type Page } from '@playwright/test';
import { fixture } from './pdf-fixture';

test.use({ serviceWorkers: 'block' });

async function setup(page: Page, lines: string[]) {
  const requests: { systemPrompt: string; evidence: { text: string }[] }[] = [];
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
  );
  await page.route('**/api/research/agent/stream', (r) => {
    requests.push(r.request().postDataJSON());
    return r.fulfill({
      contentType: 'text/event-stream',
      body:
        'data: ' +
        JSON.stringify({ delta: '错误归属：召回率为 87% [E1]。' }) +
        '\n\ndata: [DONE]\n\n',
    });
  });
  await page.goto('/');
  await expect(page.getByText('controlled', { exact: true }).first()).toBeAttached();
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(fixture('Classifier report', [['Results', ...lines]]));
  await expect(page.locator('.scan-launch[data-demo=false]').first()).toBeVisible();
  return requests;
}
async function ask(page: Page, query: string) {
  const box = page.getByLabel('输入科研目标或问题');
  await box.fill(query);
  await box.press('Enter');
  const turn = page.locator('.research-turn').last();
  await expect(turn.locator('.question-bubble')).toHaveText(query);
  await expect(turn.locator('.answer-status')).not.toHaveAttribute('data-state', 'pending');
  await turn.locator('.goal-coverage summary').click();
  return turn;
}

test('a missing metric is not a licence to reuse another score; each goal opens its own literal text', async ({
  page,
}) => {
  const calls = await setup(page, [
    'Accuracy was 87%.',
    'Recall was not reported.',
    'Inference latency was 11 ms.',
  ]);
  const turn = await ask(page, '仅依据已选论文核对准确率、召回率和延迟');
  await expect(turn.locator('.answer-status')).toContainText('草稿已隔离');
  await expect(turn).not.toContainText('错误归属');
  await expect(turn.getByRole('button', { name: '复制回答' })).toHaveCount(0);
  const plan = turn.locator('.goal-coverage');
  await expect(plan).toContainText('召回率：未命中');
  expect(calls).toHaveLength(1);
  expect(calls[0]?.systemPrompt).toContain('缺报线索');
  for (const [goal, literal] of [
    ['准确率', 'Accuracy was 87%'],
    ['召回率', 'Recall was not reported'],
    ['延迟', 'latency was 11 ms'],
  ] as const) {
    const button = plan.getByRole('button', { name: new RegExp('^' + goal + ' · ') });
    const index = Number((await button.innerText()).match(/E(\d+)/)?.[1]);
    expect(calls[0]!.evidence[index - 1]?.text).toContain(literal);
    await button.click();
    await expect(page.locator('[aria-current=location] mark').first()).toContainText(literal);
    await page.getByRole('button', { name: '返回问答', exact: true }).click();
    await expect(button).toBeFocused();
    await expect(button).toBeInViewport();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(calls).toHaveLength(1);
});

test('an entirely unreported comparison stays local and retains the negative source', async ({
  page,
}) => {
  const calls = await setup(page, [
    'The evaluation design is described below.',
    'Precision and recall were not reported.',
  ]);
  const turn = await ask(page, '核对文中精确率和召回率');
  await expect(turn.locator('.answer-status')).toContainText('缺少本地证据');
  const goals = turn.locator('.goal-coverage');
  await expect(goals).toContainText('精确率：未命中');
  await expect(goals).toContainText('召回率：未命中');
  await expect(goals).toContainText('未请求模型');
  await expect(goals.getByRole('button', { name: /缺报线索/ })).toHaveCount(2);
  await expect(turn.locator('.extract-text').first()).toContainText(
    'Precision and recall were not reported.',
  );
  expect(calls).toHaveLength(0);
});

test('an offline request never posts the question or PDF to a configured service', async ({
  page,
}) => {
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST') posts.push(r.url());
  });
  await setup(page, ['Accuracy was 87%.', 'Recall was 73%.']);
  const turn = await ask(page, '请离线核对准确率和召回率');
  await expect(turn).toContainText('离线检索');
  await expect(turn).toContainText('未经模型归纳');
  await expect(turn.locator('.goal-coverage')).toContainText('首批均有候选');
  await expect(turn.locator('.goal-coverage button')).toHaveCount(2);
  expect(posts).toEqual([]);
});

test('a shared evidence number opens the right device sentence for each model', async ({
  page,
}) => {
  const calls = await setup(page, [
    'Training of BERT BASE was performed on 4 Cloud TPUs (16 TPU chips total).',
    'Training of BERT LARGE was performed on 16 Cloud TPUs (64 TPU chips total).',
  ]);
  const box = page.getByLabel('输入科研目标或问题');
  await box.fill('BERT 训练设备数量和芯片数是多少？');
  await box.press('Enter');
  const card = page.getByLabel('逐项原文线索');
  for (const [model, count, chips] of [
    ['BASE', 4, 16],
    ['LARGE', 16, 64],
  ] as const) {
    const button = card.getByRole('button', { name: new RegExp('BERT ' + model) });
    await expect(button).toContainText(count + ' Cloud TPUs');
    await expect(button).toContainText(chips + ' TPU chips');
    await button.press('Enter');
    await expect(page.locator('[aria-current=location] mark').first()).toContainText(
      'BERT ' + model,
    );
    await page.getByRole('button', { name: '返回问答', exact: true }).click();
    await expect(button).toBeFocused();
  }
  expect(calls).toHaveLength(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('opens each architecture setting at its source and keeps upload identifiers out of the model input', async ({
  page,
}) => {
  const calls = await setup(page, [
    'BERT BASE (L=12, H=768, A=12) and BERT LARGE (L=24, H=1024, A=16).',
  ]);
  const box = page.getByLabel('输入科研目标或问题');
  await box.fill('BERT 的编码器层数和注意力头数各是多少？');
  await box.press('Enter');
  const card = page.locator('.sw-findings').last();
  const item = card.getByRole('button', { name: /bert large编码器层数/i });
  await expect(item).toContainText('24');
  await expect(card.getByRole('button', { name: /bert large注意力头数/i })).toContainText('16');
  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0]!.systemPrompt).not.toContain('upload-');
  expect(JSON.stringify(calls[0]!.evidence)).not.toContain('upload-');
  await item.click();
  await expect(page.locator('[aria-current=location]').first()).toContainText('L=24');
});
