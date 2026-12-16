import { fixture } from './pdf-fixture';
import { test, expect } from '@playwright/test';
test('judge changes an experimental phase, then exports the whole source list locally', async ({
  page,
}) => {
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST') posts.push(r.url());
  });
  await page.goto('/');
  await page.locator('.case-explore').click();
  const dialog = page.getByRole('dialog', { name: '证据对照室' });
  await dialog.getByText('方法反例').click();
  await expect(dialog).toContainText('相反表述，待人工核实');
  await dialog.getByText('将第二处改为预训练').click();
  await expect(dialog).toContainText('未检出同阶段的相反表述');
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  await page
    .getByRole('button', { name: /核对三处原文/ })
    .first()
    .click();
  const result = page.locator('.consistency').last();
  await result.locator('.cons-scope').click();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    result.locator('.cons-report').click(),
  ]);
  const stream = await file.createReadStream();
  const bytes: Buffer[] = [];
  for await (const part of stream) bytes.push(part);
  const content = Buffer.concat(bytes).toString();
  for (const s of ['示例摘录', '41.8', '41.0', '第 8 页', '个人复核']) expect(content).toContain(s);
  expect(posts).toEqual([]);
});

test('inspect the actual multi-goal evidence and retain it across a model failure', async ({
  page,
}) => {
  await page.route('**/api/research/health', (r) =>
    r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } }),
  );
  const calls: { systemPrompt: string; evidence: { text: string }[] }[] = [];
  await page.route('**/api/research/agent/stream', (r) => {
    calls.push(r.request().postDataJSON());
    return r.fulfill({ status: 503, json: { error: 'provider_unavailable', retryAfter: 12 } });
  });
  await page.goto('/');
  await expect(page.getByText('controlled', { exact: true }).first()).toBeAttached();
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      fixture('Metric comparison', [
        ['Abstract', 'The classifier achieved accuracy 93% on the held-out cohort.'],
        ['Methods', 'The inference latency was 43 ms on a single processor.'],
      ]),
    );
  await expect(page.locator('.scan-launch[data-demo=false]').first()).toBeVisible();
  const box = page.getByLabel('输入科研目标或问题');
  await box.fill('请核对准确率、延迟和召回率');
  await box.press('Enter');
  await expect(page.locator('.turn-recover')).toContainText('模型服务暂不可用');
  const task = page.locator('.goal-coverage').first();
  await task.locator('summary').click();
  await expect(task).toContainText('召回率：未命中');
  await expect(task).toContainText(/准确率：E\d/);
  await expect(task).toContainText(/延迟：E\d/);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.systemPrompt).toContain('召回率：未命中');
  expect(calls[0]?.evidence.map((x) => x.text).join(' ')).toContain('43 ms');
});
