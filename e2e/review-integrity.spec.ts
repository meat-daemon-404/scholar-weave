import { expect, test, type Page } from '@playwright/test';
import { fixture } from './pdf-fixture';
test.use({ serviceWorkers: 'block' });
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
test.beforeEach(async ({ page }) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
  );
  await page.goto('/');
  await expect(page.getByText('controlled', { exact: true }).first()).toBeAttached();
});
test('restrict source text before model, tool and excerpt selection, including empty scope', async ({
  page,
}) => {
  const bodies: { evidence: { text: string; page: number }[]; enableReAct: boolean }[] = [];
  await page.route('**/api/research/agent/stream', (r) => {
    bodies.push(r.request().postDataJSON());
    return r.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"delta":"Unknown 99% [E9]"}\n\ndata: [DONE]\n\n',
    });
  });
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture('Restricted sources', [
        [
          'A paper',
          'Abstract',
          'This proposal uses attention for translation.',
          '1 Introduction',
          'OutOfScope introduction.',
        ],
        ['Results', 'OutOfScope results are reported here.'],
      ]),
    );
  await expect(page.getByText(/已入库「/).first()).toBeAttached();
  const ask = async (goal: string) => {
    await page.getByLabel('输入科研目标或问题').fill(goal);
    await click(page, '发送');
    await expect(page.locator('.research-turn').last()).toContainText(goal);
  };
  await ask('请依据摘要说明，核心差异是什么？');
  const last = page.locator('.research-turn').last();
  await expect(last.locator('.answer-status')).toContainText('草稿已隔离');
  expect(bodies[0]?.enableReAct).toBe(false);
  expect(bodies[0]?.evidence.map((e) => [e.page, e.text])).toEqual([
    [1, 'This proposal uses attention for translation.'],
  ]);
  expect(JSON.stringify(bodies)).not.toContain('OutOfScope');
  await expect(last).not.toContainText('99%');
  await ask('仅检索第 2 页，说明结果');
  await expect(last.locator('.answer-status')).toContainText('草稿已隔离');
  expect(bodies[1]?.evidence.every((h) => h.page === 2)).toBe(true);
  await ask('仅检索第 2 页 Abstract，作者提出了什么？');
  await expect(last).toContainText('未找到可用文本');
  expect(bodies).toHaveLength(2);
});
test('separate conditions and preserve an edited paragraph, review and inline figure across reload', async ({
  page,
}) => {
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture('Hardware latency', [
        ['Abstract', 'Model A latency is 24 ms on GPU.'],
        ['Results', 'Model A latency is 98 ms on CPU.'],
      ]),
    );
  await expect(page.getByText(/已入库「/).first()).toBeAttached();
  const scan = page.getByRole('button', { name: /论文矛盾检测/ });
  await scan.click();
  const panel = page.locator('.consistency');
  await expect(panel).toHaveAttribute('data-diff', 'false');
  await expect(panel.locator('h3')).toHaveText('实验条件不同');
  await expect(panel).toContainText('GPU / CPU');
  await expect(panel).not.toContainText('相差');
  const decision = panel.getByLabel('个人复核意见');
  const draft = page.getByLabel('学术草稿', { exact: true });
  await decision.selectOption({ label: '实验条件不同' });
  await click(page, '引用到草稿');
  await expect(draft).toHaveValue(/24ms[\s\S]*98ms/);
  await click(page, '问答');
  await decision.selectOption({ label: '需核对解析' });
  await click(page, '引用到草稿');
  await click(page, '更新原段');
  expect((await draft.inputValue()).match(/个人复核意见/g)).toHaveLength(1);
  const edited = (await draft.inputValue()).replace('24ms', '24ms（手写）');
  await draft.fill(edited);
  await click(page, '问答');
  await decision.selectOption({ label: '实验条件不同' });
  await click(page, '引用到草稿');
  await expect(page.getByRole('button', { name: '更新原段' })).toBeDisabled();
  await click(page, '取消');
  await expect(draft).toHaveValue(edited);
  await click(page, '实验图表');
  await click(page, '插入草稿');
  await expect(draft).toHaveValue(/sw-figure-1\.svg/);
  const saved = await draft.inputValue();
  await expect(page.getByText('已保存到本机', { exact: true })).toBeVisible();
  await page.reload();
  await click(page, '写作与制图');
  await click(page, '写作自查');
  await expect(draft).toHaveValue(saved);
  const download = page.waitForEvent('download');
  await click(page, '下载草稿');
  const md = Buffer.concat(await (await (await download).createReadStream()).toArray()).toString(
    'utf8',
  );
  expect(md).toContain('data:image/svg+xml');
  expect(md.match(/## 参考文献/g)).toHaveLength(1);
  await click(page, '问答');
  await scan.click();
  await expect(decision).toHaveValue('实验条件不同');
});
