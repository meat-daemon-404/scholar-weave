import { expect, test, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });
const action = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('a suggested question leaves the unsent draft intact until explicitly submitted', async ({
  page,
}) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.goto('/');
  const input = page.getByLabel('输入科研目标或问题');
  const draft = '  先记下我的问题：\n训练用了哪些 GPU？  ';
  await input.fill(draft);
  await action(page, '查看示例原文').click();
  await action(page, '返回问答').click();
  await expect(input).toHaveValue(draft);
  await page.getByRole('button', { name: /提取数据/ }).click();
  const questions = page.locator('.question-bubble');
  await expect(questions).toHaveCount(1);
  await expect(questions.first()).toContainText('WMT 2014');
  await expect(input).toHaveValue(draft);
  await action(page, '发送').click();
  await expect(questions).toHaveCount(2);
  await expect(questions.last()).toHaveText(draft.trim());
  await expect(input).toHaveValue('');
});

test('submitting via Enter clears only the accepted question, never a later draft', async ({
  page,
}) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
  );
  const goals: string[] = [];
  let release!: () => void;
  const pending = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/research/agent/stream', async (r) => {
    goals.push(r.request().postDataJSON().goal);
    if (goals.length === 2) await pending;
    await r.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"delta":"Our big Transformer model achieves 28.4 BLEU."}\n\ndata: [DONE]\n\n',
    });
  });
  await page.goto('/');
  await expect(page.getByText('controlled', { exact: true }).first()).toBeAttached();
  const input = page.getByLabel('输入科研目标或问题');
  const starter = page.getByRole('button', { name: /提取数据/ });
  const sameText = await starter.locator('p').innerText();
  // Equal text doesn't imply that the user submitted their draft.
  await input.fill(sameText);
  await starter.click();
  await expect(input).toHaveValue(sameText);
  await expect(action(page, '发送')).toBeEnabled();
  const question = 'Transformer 训练用了多久？';
  const followup = '论文中的结论有哪些限制？';
  try {
    await input.fill(question);
    await input.press('Enter');
    await expect(action(page, '停止生成')).toBeVisible();
    await expect(input).toHaveValue('');
    await input.fill(followup);
    await input.press('Enter');
    await expect(input).toHaveValue(followup);
  } finally {
    release();
  }
  await expect(action(page, '发送')).toBeEnabled();
  await expect(input).toHaveValue(followup);
  expect(goals).toEqual([sameText, question]);
});

test('compact evidence controls identify the active metric without shifting the source button', async ({
  page,
  isMobile,
}) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.setViewportSize(isMobile ? { width: 320, height: 640 } : { width: 1366, height: 768 });
  await page.goto('/');
  const source = action(page, '查看示例原文');
  // A phone and a split desktop both use a narrow reading column.
  if (!isMobile) {
    await source.click();
    await expect(page.locator('[aria-current=location]')).toBeFocused();
  }
  const next = action(page, '下一条证据');
  const pager = page.getByRole('group', { name: '切换示例证据' });
  const initial = await source.boundingBox();
  for (const [name, value] of [
    ['英译法', '41.8 BLEU'],
    ['英译德', '28.4 BLEU'],
    ['训练时长', '3.5 days'],
  ] as const) {
    await expect(pager.getByText(name, { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(page.locator('blockquote mark')).toHaveText(value);
    await expect(next).toBeInViewport({ ratio: 1 });
    if (isMobile) {
      const targets = await page
        .locator('.proof-switch, .cover-quote-link, .proof-read, .cover-original')
        .evaluateAll((nodes) =>
          nodes.map((node) => {
            const { left, top, bottom, right } = node.getBoundingClientRect();
            return { left, top, bottom, right };
          }),
        );
      expect(targets).toHaveLength(4);
      for (const [index, box] of targets.entries()) {
        for (const other of targets.slice(index + 1)) {
          expect(
            box.bottom <= other.top ||
              other.bottom <= box.top ||
              box.right <= other.left ||
              other.right <= box.left,
          ).toBe(true);
        }
      }
    }
    const box = (await next.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(40);
    expect(Math.abs((await source.boundingBox())!.y - initial!.y)).toBeLessThan(1);
    if (!isMobile) await expect(page.locator('[aria-current=location] mark')).toContainText(value);
    await next.click();
  }
  await expect(page.locator('blockquote mark')).toHaveText('41.8 BLEU');
});
