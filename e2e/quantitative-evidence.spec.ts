import { expect, test, type Page } from '@playwright/test';

import { fixture } from './pdf-fixture';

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
  const scores = wrong.locator('.quick-readout');
  await expect(scores).toContainText('归属仍待核');
  await expect(scores).toContainText('示例节选');
  await expect(scores.locator('[data-same-value=true]')).toContainText('英译德');
  await expect(scores.getByRole('button', { name: /英译法/ })).toContainText('41.8 BLEU');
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

test('a number found for another model opens its original line without promoting the claim', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(isMobile ? { width: 568, height: 320 } : { width: 1366, height: 768 });
  const requests: string[] = [];
  await page.route('**/api/**', (r) => {
    if (r.request().url().endsWith('/api/research/health'))
      return r.fulfill({ json: { defaultLlmConfigured: false } });
    requests.push(r.request().url());
    return r.abort();
  });
  await page.goto('/');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture('Alpine study', [
        [
          'Abstract',
          'Model A accuracy was 72%.',
          'Model B accuracy was 81%.',
          'Model C accuracy was 84%.',
          'Model D accuracy was 91%.',
        ],
        [
          'Results',
          'Model A accuracy was 73%.',
          'Model B accuracy was 81%.',
          'Model C accuracy was 89%.',
          'Model D accuracy was 93%.',
        ],
      ]),
    );
  await expect(page.locator('.scan-launch[data-demo=false]')).toBeVisible();
  const turn = await ask(page, 'Results Model B 73%');
  const card = turn.locator('.quick-readout');
  const context = card.getByRole('button', { name: /核对数值 73% 的上下文/ });
  await expect(card).toContainText('归属仍待核');
  await expect(context).toContainText('Model A accuracy was 73%.');
  await expect(context).toBeInViewport({ ratio: 1 });
  await expect(context.locator('mark')).toHaveText('73%');
  await expect(turn.locator('.excerpt-warn')).toContainText('未能核实');
  await context.press('Enter');
  const line = page.locator('.reader-line[aria-current=location]');
  await expect(line).toContainText('Model A accuracy was 73%.');
  await expect(line.locator('mark')).toHaveText('73%');
  await page.keyboard.press('Escape');
  await expect(context).toBeFocused();
  const absent = await ask(page, 'Results Model A 97%');
  await expect(absent.locator('.quick-readout')).toContainText('当前证据未支持 97%');
  await expect(absent.locator('.number-context')).toHaveCount(0);
  const mixed = await ask(page, 'Results Model B 73% and 97%');
  await expect(mixed.locator('.quick-readout')).toContainText('说法待核 · 73%、97%');
  await expect(mixed.locator('.number-context mark')).toHaveText('73%');
  const named = await ask(page, 'Model B accuracy was 73%?');
  const report = named.locator('.consistency');
  const focus = report.locator('.cons-question');
  const picker = report.getByLabel('跳至指定对照组');
  await expect(focus).toContainText('Model B');
  await expect(focus).toContainText('原文 81%');
  await expect(report.locator('.cons-result h3')).toHaveText('2 处读数相同');
  await expect(focus).toBeInViewport({ ratio: 1 });
  await expect(picker.locator('option')).toHaveCount(4);
  await expect(picker.locator('option:checked')).toContainText('Model B');
  await expect(report.locator('.cons-grid strong')).toHaveText(['81%', '81%']);
  const origin = report.locator('.cons-entry > button').last();
  await origin.press('Enter');
  await expect(line).toContainText('Model B accuracy was 81%.');
  await page.keyboard.press('Escape');
  await expect(origin).toBeFocused();
  await picker.selectOption('0');
  await expect(report.locator('.cons-grid strong')).toHaveText(['72%', '73%']);
  await report.getByRole('button', { name: '回到 Model B' }).press('Enter');
  await expect(picker).toBeFocused();
  await expect(report.locator('.cons-grid strong')).toHaveText(['81%', '81%']);
  const unknown = await ask(page, 'Model Z accuracy was 73%?');
  await expect(unknown.locator('.cons-question')).toContainText('未匹配到 Model Z');
  const multiple = await ask(page, 'Model A and Model B accuracy?');
  await expect(multiple.locator('.cons-question')).toContainText('多个对象');
  const chinese = await ask(page, '模型 C 的准确率是 73% 吗？');
  await expect(chinese.locator('.cons-question')).toContainText('Model C');
  await expect(chinese.locator('.cons-question')).toContainText('84% / 89%');
  await expect(chinese.locator('.cons-result h3')).toContainText('相差 5 个百分点');
  expect(requests).toEqual([]);
});

test('a cited correction stays local to the named group, and discloses the fallback', async ({
  page,
}) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'Deepseek-v4-flash' } }),
  );
  let reply = 'Model B 的准确率在两处记录中均为 81%，并非 73% [E1][E2]。';
  let evidence: { text: string; section: string }[] = [];
  await page.route('**/api/research/agent/stream', (r) => {
    evidence = r.request().postDataJSON().evidence;
    return r.fulfill({
      contentType: 'text/event-stream',
      body:
        'data: ' +
        JSON.stringify({
          meta: { mode: 'llm-grounded', model: 'GLM-5.2', fallbackFrom: 'Deepseek-v4-flash' },
        }) +
        '\n\ndata: ' +
        JSON.stringify({ delta: reply }) +
        '\n\ndata: [DONE]\n\n',
    });
  });
  await page.goto('/');
  await expect(page.locator('.model-name').first()).toHaveText('Deepseek-v4-flash');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture('Audit', [
        ['Abstract', 'Model A accuracy was 72%.', 'Model B accuracy was 81%.'],
        ['Results', 'Model A accuracy was 73%.', 'Model B accuracy was 81%.'],
      ]),
    );
  await expect(page.locator('.scan-launch[data-demo=false]')).toBeVisible();
  const question = 'Model B accuracy was 73%?';
  const b = await ask(page, question);
  await expect(b.locator('.answer-status')).toHaveAttribute('data-state', 'checked');
  await expect(b.locator('.model-route')).toContainText('备用');
  await expect(b.locator('.model-route')).toContainText('GLM-5.2');
  expect(evidence[1]?.section).toMatch(/Results/i);
  await expect(b.locator('.cons-grid strong')).toHaveText(['81%', '81%']);
  await expect(b.getByLabel('跳至指定对照组').locator('option')).toHaveCount(2);
  reply = 'Model B accuracy was 73% [E1].';
  await expect((await ask(page, question)).locator('.answer-status')).toHaveAttribute(
    'data-state',
    'quarantined',
  );
  reply = 'Model A accuracy was 72% [E1].';
  await expect((await ask(page, 'Model A accuracy?')).locator('.answer-status')).toHaveAttribute(
    'data-state',
    'quarantined',
  );
});
test('the three comparison excerpts go to the model with source boundaries', async ({ page }) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'Deepseek-v4-flash' } }),
  );
  let evidence: { text: string; original: boolean }[] = [];
  await page.route('**/api/research/agent/stream', (r) => {
    evidence = r.request().postDataJSON().evidence;
    return r.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"meta":{"mode":"llm-grounded","model":"Deepseek-v4-flash"}}\n\ndata: {"delta":"摘要 41.8 [E1]。"}\n\ndata: [DONE]\n\n',
    });
  });
  await page.goto('/');
  await expect(page.locator('.model-name').first()).toHaveText('Deepseek-v4-flash');
  const t = await ask(
    page,
    '示例论文 Attention Is All You Need 英译法 BLEU 的摘要、表格和正文分别报多少？只引用节选，说明能否直接判错。',
  );
  expect(evidence[0]?.text).toMatch(/Abstract[\s\S]*41\.8/);
  expect(evidence[1]?.text).toMatch(/Table 2[\s\S]*41\.8/);
  expect(evidence[2]?.text).toMatch(/6\.1 Machine Translation[\s\S]*41\.0/);
  expect(evidence.every((x) => !x.original)).toBe(true);
  await expect(t.locator('.answer-status')).toHaveAttribute('data-state', 'quarantined');
  await expect(t.locator('.model-route')).toContainText('Deepseek-v4-flash');
});

test('directional questions only send on-topic evidence and unsupported causes cannot be copied', async ({
  page,
}) => {
  await page.route('**/api/research/health', (route) =>
    route.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
  );
  let evidence: { text: string; paperId: string }[] = [];
  let blocked = false;
  let toolsEnabled: boolean | undefined;
  await page.route('**/api/research/agent/stream', (route) => {
    evidence = route.request().postDataJSON().evidence;
    toolsEnabled = route.request().postDataJSON().enableReAct;
    const frame = blocked
      ? { delta: '【证据检查】已隐藏缺少直接依据的归因，原因待核对。', attributionBlocked: true }
      : { delta: '英译德取得了 28.4 BLEU [E1]。' };
    return route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: ' + JSON.stringify(frame) + '\n\ndata: [DONE]\n\n',
    });
  });
  await page.goto('/');
  await expect(page.locator('.model-name').first()).toHaveText('controlled');
  const t = await ask(
    page,
    '请从 Attention Is All You Need 的示例节选中提取英译德的 BLEU 分数，附证据编号，一句话回答。',
  );
  await expect(t.locator('.answer-status')).toHaveAttribute('data-state', 'checked');
  expect(evidence.length).toBeGreaterThan(0);
  for (const source of evidence) {
    expect(source.text).not.toContain('million sentence pairs');
    expect(source.text).toContain('English-to-German');
    expect(source.text).toContain('BLEU');
  }
  blocked = true;
  const u = await ask(page, '1706.03762v7 的英译德 BLEU 是多少？能归因于样本量吗？');
  expect(evidence.length).toBe(1);
  expect(evidence[0]?.text).toContain('English-to-French');
  expect(toolsEnabled).toBe(false);
  await expect(u.locator('.answer-status')).toContainText('原因缺少直接证据');
  await expect(u.getByRole('button', { name: '复制回答' })).toHaveCount(0);
  evidence = [];
  const absent = await ask(page, '1706.03762v2 的英译德 BLEU 是多少？');
  await expect(absent).toContainText('已选文献中缺少指定版本');
  expect(evidence).toHaveLength(0);
});
