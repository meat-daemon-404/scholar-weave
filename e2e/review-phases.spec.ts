import { test, expect } from '@playwright/test';
import { fixture } from './pdf-fixture';

test.use({ serviceWorkers: 'block' });

for (const phase of ['training', 'inference']) {
  test(
    'training vs ' + phase + ' keeps timing context from PDF to draft and reload',
    async ({ page }) => {
      const posts: string[] = [];
      page.on('request', (r) => {
        if (r.method() === 'POST') posts.push(r.url());
      });
      await page.route('**/api/research/health', (r) =>
        r.fulfill({ json: { defaultLlmConfigured: false } }),
      );
      await page.goto('/');
      await page
        .locator('input[type=file]')
        .first()
        .setInputFiles(
          fixture('Model T timings', [
            ['Abstract', 'Model T had a training latency of 21 ms.'],
            ['3. Results', 'Model T had a ' + phase + ' latency of 7 ms.'],
          ]),
        );
      await page.locator('.scan-launch[data-demo=false]').first().click();
      const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
      if (phase === 'inference') {
        await expect(panel.locator('h3')).toHaveText('实验条件不同');
        await expect(panel).not.toContainText(/14\s*ms/);
        await expect(panel.locator('.cons-split')).toHaveText([
          '计时阶段 · 训练',
          '计时阶段 · 推理',
        ]);
      } else await expect(panel.locator('h3')).toHaveText(/相差\s*14\s*ms/);
      await panel.getByRole('button', { name: '引用到草稿' }).click();
      const draft = page.getByLabel('学术草稿', { exact: true });
      await expect(draft).toHaveValue(/21\s*ms[\s\S]*7\s*ms/);
      if (phase === 'inference') {
        await expect(draft).not.toHaveValue(/14\s*ms/);
        await expect(draft).toHaveValue(/计时阶段 训练[\s\S]*计时阶段 推理/);
      }
      const original = await draft.inputValue();
      await draft.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(5, 9));
      await page.reload();
      await page.getByRole('button', { name: /^写作/ }).first().click();
      await expect(draft).toHaveValue(original);
      await expect
        .poll(() =>
          draft.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]),
        )
        .toEqual([5, 9]);
      expect(posts).toEqual([]);
    },
  );
}
