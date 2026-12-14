import { expect, test, type Page } from '@playwright/test';
import { fixture } from './pdf-fixture';

test.use({ serviceWorkers: 'block' });
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
test.beforeEach(async ({ page }) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
  );
});
test('inspect a local example without agent calls, PDF imports or draft loss', async ({ page }) => {
  const calls: string[] = [];
  await page.route('**/api/research/{agent,arxiv}/**', (r) => {
    calls.push(r.request().url());
    return r.abort();
  });
  await page.goto('/');
  await expect(page.getByText('controlled', { exact: true }).first()).toBeAttached();
  const question = page.getByLabel('输入科研目标或问题');
  await question.fill('保留我正在编辑的问题');
  const launch = page.getByRole('button', { name: /论文矛盾检测/ });
  await expect(launch).toBeInViewport();
  await launch.click();
  const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
  await expect(panel).toContainText('示例摘录 · 非原件');
  await expect(panel).toContainText('相差 0.8 BLEU');
  await expect(panel.getByRole('button', { name: /载入原件并定位/ })).toHaveCount(3);
  await expect(panel.getByText('引用到草稿')).toHaveCount(0);
  await expect(question).toHaveValue('保留我正在编辑的问题');
  expect(calls).toEqual([]);
});
test('distinguish a missing premise from the training hardware with an actual source', async ({
  page,
}) => {
  await page.route('**/api/research/agent/**', (r) => r.abort());
  await page.goto('/');
  await page.getByRole('button', { name: /核验结论/ }).click();
  const panel = page.locator('.quick-readout');
  await expect(panel).toContainText('当前证据未支持 512 TPU');
  await panel.getByRole('button', { name: /8 P100 GPUs/ }).click();
  await expect(page.locator('[aria-current=location] mark').first()).toContainText('8 P100 GPUs');
});
test('native measurements show up before the stream returns, preserve evidence and a single bibliography', async ({
  page,
}) => {
  const pdf = fixture('Model Comparison', [
    ['Experimental Models', 'Abstract', 'Model A accuracy is 94%.'],
    ['3.2 Results', 'Model A accuracy is 90%.', 'Model B accuracy is 88%.'],
  ]);
  let finish!: () => void;
  const gate = new Promise<void>((r) => {
    finish = r;
  });
  await page.route('**/api/research/agent/stream', async (r) => {
    await gate;
    await r.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"delta":"Unfounded statement 99% [E1]"}\n\ndata: [DONE]\n\n',
    });
  });
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(pdf);
  const launch = page.getByRole('button', { name: /论文矛盾检测/ });
  await expect(launch).toContainText('94%');
  await click(page, '写作与制图');
  await click(page, '写作自查');
  const draft = page.getByLabel('学术草稿', { exact: true });
  await draft.fill('我的原始段落 [3]\n\n## 参考文献\n[3] Earlier work');
  await click(page, '问答');
  await page.getByLabel('输入科研目标或问题').fill('Model A accuracy 是否一致？');
  await click(page, '发送');
  const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
  try {
    await expect(panel).toContainText('相差 4 个百分点');
    await expect(panel).not.toContainText('88%');
    await expect(page.getByRole('button', { name: '停止生成' })).toBeVisible();
  } finally {
    finish();
  }
  await expect(page.locator('.answer-status')).toContainText('草稿已隔离');
  await expect(page.locator('.research-turn')).not.toContainText('Unfounded');
  const link = panel.getByRole('button', { name: /定位.*90%/ });
  await link.click();
  await expect(page.locator('[aria-current=location] mark').first()).toContainText('90');
  await click(page, '返回问答');
  await expect(link).toBeFocused();
  await panel.getByLabel('个人复核意见').selectOption({ label: '保留分歧' });
  await click(page, '引用到草稿');
  await expect(draft).toHaveValue(
    /我的原始段落 \[3\][\s\S]*94%[\s\S]*90%[\s\S]*保留分歧 \[4\][\s\S]*\[3\] Earlier work[\s\S]*\[4\] Model Comparison/,
  );
  const original = await draft.inputValue();
  await click(page, '问答');
  await click(page, '引用到草稿');
  await expect(draft).toHaveValue(original);
  await click(page, '实验图表');
  await click(page, '插入草稿');
  await expect(draft).toHaveValue(/sw-figure-1\.svg[\s\S]*演示数据[\s\S]*## 参考文献/);
  const save = page.waitForEvent('download');
  await click(page, '下载草稿');
  const data = await (await (await save).createReadStream()).toArray();
  const md = Buffer.concat(data).toString('utf8');
  expect(md).toContain('data:image/svg+xml');
  expect(md.match(/## 参考文献/g)).toHaveLength(1);
});
