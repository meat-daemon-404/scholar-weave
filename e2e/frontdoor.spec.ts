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

test('the score, units and source controls remain distinct at text zoom and narrow breakpoints', async ({
  page,
  isMobile,
}) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: false } }),
  );
  await page.goto('/');
  const strip = page.locator('.proof-strip');
  const current = strip.locator('button[aria-pressed=true]');
  const cases = isMobile
    ? ([
        [349, 100],
        [320, 200],
        [390, 150],
        [460, 125],
      ] as const)
    : ([
        [991, 100],
        [844, 200],
        [1366, 150],
      ] as const);
  for (const [width, scale] of cases) {
    await page.setViewportSize({ width, height: 768 });
    let height: number | undefined;
    for (const [index, value] of ['41.8 BLEU', '28.4 BLEU', '3.5 days'].entries()) {
      if (index) await current.press('ArrowRight');
      else await current.press('Home');
      await expect(current).toBeFocused();
      await expect(strip.locator('mark')).toHaveText(value);
      await strip.evaluate((bar, zoom) => {
        const nodes = [bar, ...bar.querySelectorAll<HTMLElement>('button,blockquote,mark,span,b')];
        nodes.forEach((node) => node.style.removeProperty('font-size'));
        const sizes = nodes.map((node) => parseFloat(getComputedStyle(node).fontSize));
        if (zoom !== 100)
          nodes.forEach((node, i) => (node.style.fontSize = (sizes[i]! * zoom) / 100 + 'px'));
      }, scale);
      await strip.scrollIntoViewIfNeeded();
      const report = await strip.evaluate((bar) => {
        const bounds = bar.getBoundingClientRect();
        const problems: string[] = [];
        const boxes: { name: string; left: number; right: number; top: number; bottom: number }[] =
          [];
        for (const item of bar.querySelectorAll('button,blockquote > span,.proof-label')) {
          if (!item.getClientRects().length) continue;
          const name = item.getAttribute('aria-label') ?? item.textContent ?? '';
          const box = item.getBoundingClientRect();
          const content = document.createRange();
          content.selectNodeContents(item);
          const text = content.getBoundingClientRect();
          const left = Math.min(box.left, text.left),
            right = Math.max(box.right, text.right);
          if (left < bounds.left - 1 || right > bounds.right + 1) problems.push('clipped ' + name);
          if (item.tagName === 'BUTTON' && (left < box.left - 1 || right > box.right + 1))
            problems.push('overflow ' + name);
          for (const other of boxes)
            if (
              left < other.right - 0.5 &&
              right > other.left + 0.5 &&
              box.top < other.bottom - 0.5 &&
              box.bottom > other.top + 0.5
            )
              problems.push(name + ' overlaps ' + other.name);
          boxes.push({ name, left, right, top: box.top, bottom: box.bottom });
        }
        return { height: bounds.height, problems };
      });
      expect(report.problems, width + 'px / ' + scale + '% / ' + value).toEqual([]);
      height ??= report.height;
      expect(Math.abs(report.height - height)).toBeLessThan(1);
      await expect(current).toBeInViewport({ ratio: 1 });
    }
    await current.press('Tab');
    await expect(action(page, '下一条证据')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(action(page, '查看 3.5 days 的示例原句')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(action(page, '查看示例原文')).toBeFocused();
  }
});
