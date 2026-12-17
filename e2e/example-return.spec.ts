import { fixture } from './pdf-fixture';
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

for (const compact of [false, true]) {
  test(
    'an offline reviewer can trace both versions and return without losing a draft · ' +
      (compact ? 'compact dark' : 'light'),
    async ({ page, isMobile }) => {
      const [width, height]: [number, number] = isMobile
        ? compact
          ? [320, 640]
          : [390, 844]
        : compact
          ? [1280, 720]
          : [1366, 768];
      await page.setViewportSize({ width, height });
      if (compact) await page.addInitScript(() => localStorage.setItem('sw_theme_mode', 'dark'));
      const requests: string[] = [];
      await page.route('**/api/**', (r) => {
        if (new URL(r.request().url()).pathname === '/api/research/health')
          return r.fulfill({ json: { defaultLlmConfigured: true, defaultModel: 'controlled' } });
        requests.push(r.request().method());
        return r.abort();
      });
      await page.goto('/');
      const draft = page.getByLabel('输入科研目标或问题');
      const original = '  评委问题：\n为什么正文没变？  ';
      await draft.fill(original);
      const launch = page.getByRole('button', { name: /核对三处原文/ });
      await launch.press('Enter');
      const panel = page.getByRole('region', { name: '论文内部矛盾检测' });
      await expect(panel).toBeFocused();
      await expect(panel).toHaveAccessibleDescription(/相差 0.8 BLEU/);
      const back = panel.getByRole('button', { name: '返回示例首页' });
      const versions = panel.getByRole('button', { name: '对照 v1 与 v7' });
      const scope = panel.getByRole('button', { name: /检测范围/ });
      for (const item of [
        back,
        versions,
        scope,
        panel.getByRole('button', { name: '载入原件核对' }),
      ]) {
        await expect(item).toBeInViewport({ ratio: 0.99 });
        await expect
          .poll(() =>
            item.evaluate((el) => {
              const b = el.getBoundingClientRect();
              return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
            }),
          )
          .toBe(true);
      }
      await scope.press('Enter');
      const report = panel.getByRole('button', { name: /导出全部复核记录/ });
      const exported = page.waitForEvent('download');
      await report.press('Enter');
      const download = await exported;
      const text = readFileSync(await download.path(), 'utf8');
      expect(download.suggestedFilename()).toMatch(/\.txt$/i);
      expect(text).toContain('示例摘录 · 不是原件全文检测');
      expect(text).toContain('41.8');
      expect(text).toContain('41.0');
      expect(text).not.toContain('评委问题');
      await page.keyboard.press('Escape');
      await expect(scope).toBeFocused();
      await expect(scope).toHaveAttribute('aria-expanded', 'false');
      await versions.press('Enter');
      const dialog = page.getByRole('dialog', { name: '证据对照室' });
      await expect(dialog.locator('tbody td b')).toHaveText(['41.8', '41.8', '41.0']);
      await expect(dialog).toContainText('非全文检测');
      await page.keyboard.press('Escape');
      await expect(versions).toBeFocused();
      await expect(panel).toBeVisible();
      await back.press('Enter');
      await expect(launch).toBeFocused();
      await expect(launch).toBeInViewport({ ratio: 1 });
      await expect(draft).toHaveValue(original);
      await expect(page.locator('.chat-scroll')).toHaveJSProperty('scrollTop', 0);
      await launch.press('Enter');
      await expect(panel).toBeFocused();
      await expect(panel.locator('.cons-excerpt mark')).toHaveText(['41.8', '41.8', '41.0']);
      expect(requests).toEqual([]);
    },
  );
}

test('an uploaded paper cannot inherit sample versions or dismiss a research turn', async ({
  page,
}) => {
  const unexpected: string[] = [];
  await page.route('**/api/**', (r) => {
    if (new URL(r.request().url()).pathname === '/api/research/health')
      return r.fulfill({ json: { defaultLlmConfigured: false } });
    unexpected.push(r.request().method());
    return r.abort();
  });
  await page.goto('/');
  const input = page.getByLabel('输入科研目标或问题');
  await input.fill('请离线检索 Transformer');
  await input.press('Enter');
  await expect(page.locator('.question-bubble')).toHaveCount(1);
  await page.getByRole('button', { name: '检测当前论文内部矛盾' }).click();
  const preview = page.getByRole('region', { name: '论文内部矛盾检测' }).last();
  await expect(preview).toContainText('示例摘录 · 非原件');
  await expect(page.locator('.composer-note')).toBeVisible();
  await expect(preview.getByRole('button', { name: '返回示例首页' })).toHaveCount(0);
  await expect(page.locator('.question-bubble')).toHaveCount(1);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '上传 PDF 或 CSV' }).click();
  await (await chooser).setFiles(
    fixture('Only this version', [
      ['Test', 'Abstract', 'Model B accuracy was 84%.'],
      ['Results', 'Model B accuracy was 87%.'],
    ]),
  );
  await expect(page.getByText(/已入库「/).first()).toBeAttached();
  await page.getByRole('button', { name: '检测当前论文内部矛盾' }).click();
  await expect(preview).toContainText('已检查 2 / 2 页');
  await expect(preview).toBeFocused();
  await expect(preview.getByRole('button', { name: '对照 v1 与 v7' })).toHaveCount(0);
  await expect(preview.getByRole('button', { name: '返回示例首页' })).toHaveCount(0);
  await expect(page.locator('.question-bubble')).toHaveCount(1);
  expect(unexpected).toEqual([]);
});
